//! Direct `symphonia` audio decoder producing `i16` samples.
//!
//! This replaces `rodio::Decoder` for playback. `rodio` 0.19 has a bug where its
//! internal `ReadSeekSource` hardcodes `MediaSource::byte_len() == None`, which
//! makes the MP4/M4A demuxer hit a `SeekError` while locating the `moov` atom
//! (those files need a seekable, length-known stream). `SymphoniaDecoder::new`
//! then hits `unreachable!()` and panics.
//!
//! We build the `MediaSourceStream` from a `std::fs::File` directly (for which
//! `symphonia` already implements `MediaSource` with a correct `byte_len`), so
//! AAC/M4A seek correctly and every SeekError surfaces as a clean `Result`
//! instead of a panic.

use std::fs::File;
use std::time::Duration;

use rodio::source::SeekError;
use rodio::Source;
use symphonia::core::audio::{AudioBufferRef, SampleBuffer, SignalSpec};
use symphonia::core::codecs::{Decoder as CodecDecoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{
    FormatOptions, FormatReader, SeekMode, SeekTo, SeekedTo,
};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;
use symphonia::default::{get_codecs, get_probe};

/// Decoder errors are not fatal; retry on the next packet up to this many times.
const MAX_DECODE_RETRIES: usize = 3;

/// Decodes a single audio file (any format `symphonia` understands) into `i16`.
pub struct Decoder {
    decoder: Box<dyn CodecDecoder>,
    current_frame_offset: usize,
    format: Box<dyn FormatReader>,
    total_duration: Option<Time>,
    buffer: SampleBuffer<i16>,
    spec: SignalSpec,
}

/// A boxed seek error we can stuff into [`rodio::source::SeekError::Other`].
#[derive(Debug)]
struct SeekFail(String);

impl std::fmt::Display for SeekFail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for SeekFail {}

impl Decoder {
    /// Opens `file` and prepares to decode it. `extension` is an optional file
    /// extension hint (e.g. `"m4a"`, `"mp3"`) that helps format probing.
    pub fn new(file: File, extension: Option<&str>) -> Result<Self, String> {
        let mss = MediaSourceStream::new(Box::new(file), Default::default());

        let mut hint = Hint::new();
        if let Some(ext) = extension {
            hint.with_extension(ext);
        }

        let format_opts = FormatOptions {
            enable_gapless: true,
            ..Default::default()
        };
        let metadata_opts = MetadataOptions::default();

        let mut probed = get_probe()
            .format(&hint, mss, &format_opts, &metadata_opts)
            .map_err(|e| e.to_string())?;

        let track = probed
            .format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or_else(|| "no supported audio track".to_string())?;
        let track_id = track.id;

        let mut codec = get_codecs()
            .make(&track.codec_params, &DecoderOptions::default())
            .map_err(|e| e.to_string())?;

        let total_duration = track
            .codec_params
            .time_base
            .zip(track.codec_params.n_frames)
            .map(|(base, frames)| base.calc_time(frames));

        // Decode the first frame so `spec`/`buffer` are populated.
        let mut decode_errors = 0usize;
        loop {
            let packet = match probed.format.next_packet() {
                Ok(p) => p,
                Err(SymphoniaError::IoError(_)) => break,
                Err(e) => return Err(e.to_string()),
            };
            if packet.track_id() != track_id {
                continue;
            }
            match codec.decode(&packet) {
                Ok(decoded) => {
                    let spec = decoded.spec().to_owned();
                    let buffer = make_buffer(decoded, &spec);
                    return Ok(Self {
                        decoder: codec,
                        current_frame_offset: 0,
                        format: probed.format,
                        total_duration,
                        buffer,
                        spec,
                    });
                }
                Err(SymphoniaError::DecodeError(_)) => {
                    decode_errors += 1;
                    if decode_errors > MAX_DECODE_RETRIES {
                        return Err("decode failed after retries".to_string());
                    }
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Err("no decodable audio found".to_string())
    }

    fn refine_position(&mut self, seek_res: SeekedTo) -> Result<(), SeekError> {
        let mut samples_to_pass = seek_res.required_ts - seek_res.actual_ts;
        let packet = loop {
            let candidate = self
                .format
                .next_packet()
                .map_err(|e| other(e.to_string()))?;
            if candidate.dur() > samples_to_pass {
                break candidate;
            } else {
                samples_to_pass -= candidate.dur();
            }
        };

        let mut decoded = self.decoder.decode(&packet);
        for _ in 0..MAX_DECODE_RETRIES {
            if decoded.is_err() {
                let packet = self.format.next_packet().map_err(|e| other(e.to_string()))?;
                decoded = self.decoder.decode(&packet);
            }
        }

        let decoded = decoded.map_err(|e| other(e.to_string()))?;
        decoded.spec().clone_into(&mut self.spec);
        self.buffer = make_buffer(decoded, &self.spec);
        self.current_frame_offset = samples_to_pass as usize * self.channels() as usize;
        Ok(())
    }
}

fn other(msg: String) -> SeekError {
    SeekError::Other(Box::new(SeekFail(msg)))
}

fn make_buffer(decoded: AudioBufferRef, spec: &SignalSpec) -> SampleBuffer<i16> {
    let duration = symphonia::core::units::Duration::from(decoded.capacity() as u64);
    let mut buffer = SampleBuffer::<i16>::new(duration, *spec);
    buffer.copy_interleaved_ref(decoded);
    buffer
}

fn skip_back_a_tiny_bit(Time { mut seconds, mut frac }: Time) -> Time {
    frac -= 0.0001;
    if frac < 0.0 {
        seconds = seconds.saturating_sub(1);
        frac = 1.0 - frac;
    }
    Time { seconds, frac }
}

impl Source for Decoder {
    #[inline]
    fn current_frame_len(&self) -> Option<usize> {
        Some(self.buffer.samples().len())
    }

    #[inline]
    fn channels(&self) -> u16 {
        self.spec.channels.count() as u16
    }

    #[inline]
    fn sample_rate(&self) -> u32 {
        self.spec.rate
    }

    #[inline]
    fn total_duration(&self) -> Option<Duration> {
        self.total_duration
            .map(|Time { seconds, frac }| Duration::from_secs_f64(seconds as f64 + frac))
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        let seek_beyond_end = self
            .total_duration()
            .is_some_and(|dur| dur.saturating_sub(pos).as_millis() < 1);

        let time = if seek_beyond_end {
            let time = self.total_duration.expect("is_some guarantees Some");
            skip_back_a_tiny_bit(time)
        } else {
            pos.as_secs_f64().into()
        };

        // Make sure the next sample is aligned to the first channel.
        let to_skip = self.current_frame_offset % self.channels() as usize;

        let seek_res = self
            .format
            .seek(SeekMode::Accurate, SeekTo::Time { time, track_id: None })
            .map_err(|e| other(e.to_string()))?;

        self.refine_position(seek_res)?;
        self.current_frame_offset += to_skip;

        Ok(())
    }
}

impl Iterator for Decoder {
    type Item = i16;

    #[inline]
    fn next(&mut self) -> Option<i16> {
        if self.current_frame_offset >= self.buffer.len() {
            let packet = self.format.next_packet().ok()?;
            let mut decoded = self.decoder.decode(&packet);
            for _ in 0..MAX_DECODE_RETRIES {
                if decoded.is_err() {
                    let packet = self.format.next_packet().ok()?;
                    decoded = self.decoder.decode(&packet);
                }
            }
            let decoded = decoded.ok()?;
            decoded.spec().clone_into(&mut self.spec);
            self.buffer = make_buffer(decoded, &self.spec);
            self.current_frame_offset = 0;
        }

        let sample = *self.buffer.samples().get(self.current_frame_offset)?;
        self.current_frame_offset += 1;

        Some(sample)
    }
}
