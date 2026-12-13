//! Audio decoding for playback, producing interleaved `i16` samples.
//!
//! Most formats are decoded by `symphonia` directly (through
//! [`SymphoniaDecoder`]). Three formats Symphonia 0.5 does not implement are
//! decoded to in-memory PCM via dedicated pure-Rust crates and wrapped in a
//! [`Decoder::Pcm`] variant backed by `rodio`'s `SamplesBuffer`:
//!
//! - **Opus** (`.opus`) via `opus-pure`
//! - **WavPack** (`.wv`) via `wavicle`
//! - **Monkey's Audio** (`.ape`) via `ape-decoder`
//!
//! The `symphonia` path replaces `rodio::Decoder` for playback. `rodio` 0.19
//! has a bug where its internal `ReadSeekSource` hardcodes
//! `MediaSource::byte_len() == None`, which makes the MP4/M4A demuxer hit a
//! `SeekError` while locating the `moov` atom (those files need a seekable,
//! length-known stream). `SymphoniaDecoder::new` then hits `unreachable!()` and
//! panics. We build the `MediaSourceStream` from a `std::fs::File` directly
//! (for which `symphonia` already implements `MediaSource` with a correct
//! `byte_len`), so AAC/M4A seek correctly and every SeekError surfaces as a
//! clean `Result` instead of a panic.

use std::fs::File;
use std::path::Path;
use std::time::Duration;

use rodio::buffer::SamplesBuffer;
use rodio::source::SeekError;
use rodio::Source;
use symphonia::core::audio::{AudioBufferRef, SampleBuffer, SignalSpec};
use symphonia::core::codecs::{Decoder as CodecDecoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, Packet, SeekMode, SeekTo, SeekedTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;
use symphonia::default::{get_codecs, get_probe};

/// Decoder errors are not fatal; retry on the next packet up to this many times.
const MAX_DECODE_RETRIES: usize = 3;

/// The single decoder type used across playback, dispatch-capable so each file
/// can select the right backend (symphonia vs. in-memory PCM decoders).
pub enum Decoder {
    Symphonia(SymphoniaDecoder),
    Pcm(SamplesBuffer<i16>),
}

impl Decoder {
    /// Opens `path` and prepares it for decoding, choosing the decoder by file
    /// extension: `.opus`, `.wv`, and `.ape` use their dedicated backends;
    /// everything else goes through symphonia.
    pub fn new(path: &str) -> Result<Self, String> {
        let extension = Path::new(path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase());

        match extension.as_deref() {
            Some("opus") => decode_opus(path).map(|(samples, channels, sample_rate)| {
                Decoder::Pcm(SamplesBuffer::new(channels, sample_rate, samples))
            }),
            Some("wv") => decode_wavpack(path).map(|(samples, channels, sample_rate)| {
                Decoder::Pcm(SamplesBuffer::new(channels, sample_rate, samples))
            }),
            Some("ape") => decode_ape(path).map(|(samples, channels, sample_rate)| {
                Decoder::Pcm(SamplesBuffer::new(channels, sample_rate, samples))
            }),
            _ => {
                let file = File::open(path).map_err(|e| format!("open file: {e}"))?;
                SymphoniaDecoder::new(file, extension.as_deref()).map(Decoder::Symphonia)
            }
        }
    }
}

impl Iterator for Decoder {
    type Item = i16;

    fn next(&mut self) -> Option<i16> {
        match self {
            Decoder::Symphonia(d) => d.next(),
            Decoder::Pcm(d) => d.next(),
        }
    }
}

impl Source for Decoder {
    fn current_frame_len(&self) -> Option<usize> {
        match self {
            Decoder::Symphonia(d) => d.current_frame_len(),
            Decoder::Pcm(d) => d.current_frame_len(),
        }
    }

    fn channels(&self) -> u16 {
        match self {
            Decoder::Symphonia(d) => d.channels(),
            Decoder::Pcm(d) => d.channels(),
        }
    }

    fn sample_rate(&self) -> u32 {
        match self {
            Decoder::Symphonia(d) => d.sample_rate(),
            Decoder::Pcm(d) => d.sample_rate(),
        }
    }

    fn total_duration(&self) -> Option<Duration> {
        match self {
            Decoder::Symphonia(d) => d.total_duration(),
            Decoder::Pcm(d) => d.total_duration(),
        }
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        match self {
            Decoder::Symphonia(d) => d.try_seek(pos),
            Decoder::Pcm(d) => d.try_seek(pos),
        }
    }
}

/// Decodes a single audio file (any format `symphonia` understands) into `i16`.
pub struct SymphoniaDecoder {
    decoder: Box<dyn CodecDecoder>,
    current_frame_offset: usize,
    format: Box<dyn FormatReader>,
    total_duration: Option<Time>,
    buffer: SampleBuffer<i16>,
    spec: SignalSpec,
    /// The audio track being decoded. Containers can interleave packets from
    /// other tracks (video, cover art, chapters, a second audio stream), and
    /// those must never reach this track's codec.
    track_id: u32,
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

impl SymphoniaDecoder {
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
                        track_id,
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

    /// The next packet that belongs to our track.
    fn next_track_packet(&mut self) -> Result<Packet, SymphoniaError> {
        loop {
            let packet = self.format.next_packet()?;
            if packet.track_id() == self.track_id {
                return Ok(packet);
            }
        }
    }

    fn refine_position(&mut self, seek_res: SeekedTo) -> Result<(), SeekError> {
        let mut samples_to_pass = seek_res.required_ts.saturating_sub(seek_res.actual_ts);
        let packet = loop {
            let candidate = self.next_track_packet().map_err(|e| other(e.to_string()))?;
            if candidate.dur() > samples_to_pass {
                break candidate;
            } else {
                samples_to_pass -= candidate.dur();
            }
        };

        let mut decoded = self.decoder.decode(&packet);
        for _ in 0..MAX_DECODE_RETRIES {
            if decoded.is_err() {
                let packet = self.next_track_packet().map_err(|e| other(e.to_string()))?;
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

fn skip_back_a_tiny_bit(
    Time {
        mut seconds,
        mut frac,
    }: Time,
) -> Time {
    frac -= 0.0001;
    if frac < 0.0 {
        if seconds == 0 {
            // Can't go before the start.
            return Time {
                seconds: 0,
                frac: 0.0,
            };
        }
        seconds -= 1;
        // Borrow one second: frac is negative here, so 1.0 + frac ∈ [0.9999, 1).
        frac += 1.0;
    }
    Time { seconds, frac }
}

impl Source for SymphoniaDecoder {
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
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time,
                    track_id: Some(self.track_id),
                },
            )
            .map_err(|e| other(e.to_string()))?;

        self.refine_position(seek_res)?;
        self.current_frame_offset += to_skip;

        Ok(())
    }
}

impl Iterator for SymphoniaDecoder {
    type Item = i16;

    #[inline]
    fn next(&mut self) -> Option<i16> {
        if self.current_frame_offset >= self.buffer.len() {
            // End of stream, an I/O error (e.g. the file vanished mid-read),
            // or too many consecutive bad packets all end the track cleanly.
            let packet = self.next_track_packet().ok()?;
            let mut decoded = self.decoder.decode(&packet);
            for _ in 0..MAX_DECODE_RETRIES {
                if decoded.is_err() {
                    let packet = self.next_track_packet().ok()?;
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

/// Decodes a `.opus` (Ogg Opus) file to interleaved `i16` PCM.
fn decode_opus(path: &str) -> Result<(Vec<i16>, u16, u32), String> {
    use opus_pure::{OggOpusReader, Trim, MAX_PACKET_SAMPLES};

    let file = File::open(path).map_err(|e| format!("open file: {e}"))?;
    let mut reader = OggOpusReader::new(std::io::BufReader::new(file))
        .map_err(|e| format!("parse opus: {e}"))?;
    let head = reader.head().clone();
    let channels = head.channel_count as usize;

    // Opus decodes to 8/12/16/24/48 kHz only; fall back to 48 kHz otherwise.
    let requested = head.input_sample_rate as i32;
    let rate = match requested {
        8_000 | 12_000 | 16_000 | 24_000 | 48_000 => requested,
        _ => 48_000,
    };

    // Only mapping family 0 (mono/stereo) is handled; surround needs an
    // OpusMSDecoder which this backend does not wire up.
    let mut decoder = head
        .decoder(rate)
        .map_err(|e| format!("opus decoder: {e}"))?;
    let mut trim = Trim::new(&head, rate, channels).map_err(|e| format!("opus trim: {e}"))?;

    // Sized for the longest packet Opus allows; `decode_s16` returns how many
    // samples were actually produced.
    let mut block = vec![0i16; MAX_PACKET_SAMPLES * channels];
    let mut samples = Vec::new();

    for packet in reader.packets() {
        let packet = packet.map_err(|e| format!("opus packet: {e}"))?;
        let n = decoder
            .decode_s16(&packet.data, MAX_PACKET_SAMPLES, &mut block)
            .map_err(|e| format!("opus decode: {e}"))?;
        samples.extend_from_slice(trim.keep(&packet, &block[..n * channels]));
    }

    Ok((samples, channels as u16, rate as u32))
}

/// Decodes a `.wv` (WavPack) file to interleaved `i16` PCM.
fn decode_wavpack(path: &str) -> Result<(Vec<i16>, u16, u32), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read file: {e}"))?;
    let audio = wavpack_audio(&bytes);
    let stream = wavicle::decode_stream(audio).map_err(|e| format!("wavpack decode: {e}"))?;

    let channels = stream.channels as u16;
    let sample_rate = stream.sample_rate;

    // Integer WavPack arrives as i32 widened to `bits_per_sample`; float
    // WavPack stores raw IEEE-754 bit patterns in each i32 (see wavicle's
    // `float_values`). Convert both to the 16-bit playback pipeline.
    let samples: Vec<i16> = if stream.is_float {
        stream
            .samples
            .iter()
            .map(|&s| {
                (f32::from_bits(s as u32) * 32767.0)
                    .round()
                    .clamp(-32768.0, 32767.0) as i16
            })
            .collect()
    } else {
        let shift = stream.bits_per_sample.saturating_sub(16);
        stream
            .samples
            .iter()
            .map(|&s| (s >> shift) as i16)
            .collect()
    };

    Ok((samples, channels, sample_rate))
}

/// Strips optional metadata (a leading tag, or a trailing APEv2 tag) from a
/// WavPack byte stream so only the `wvpk` audio blocks remain. `wavicle`'s
/// block iterator is strict and rejects anything before or after the blocks.
fn wavpack_audio(bytes: &[u8]) -> &[u8] {
    // Audio begins at the first `wvpk` block magic (some files prepend a tag).
    let start = bytes.windows(4).position(|w| w == b"wvpk").unwrap_or(0);
    let rest = &bytes[start..];

    // A trailing APEv2 tag is `APETAGEX`-prefixed (header + footer); cut it off.
    let end = rest
        .windows(8)
        .position(|w| w == b"APETAGEX")
        .unwrap_or(rest.len());

    &rest[..end]
}

/// Decodes a `.ape` (Monkey's Audio) file to interleaved `i16` PCM.
fn decode_ape(path: &str) -> Result<(Vec<i16>, u16, u32), String> {
    let file = File::open(path).map_err(|e| format!("open file: {e}"))?;
    let mut decoder = ape_decoder::ApeDecoder::new(std::io::BufReader::new(file))
        .map_err(|e| format!("parse ape: {e}"))?;

    let info = decoder.info().clone();
    let channels = info.channels;
    let sample_rate = info.sample_rate;

    if info.is_floating_point {
        return Err("floating-point APE is not supported".to_string());
    }

    let pcm = decoder
        .decode_all()
        .map_err(|e| format!("ape decode: {e}"))?;
    let samples = ape_pcm_to_i16(&pcm, info.bits_per_sample, info.is_signed_8bit)?;

    Ok((samples, channels, sample_rate))
}

/// Converts raw APE PCM bytes (little-endian, interleaved) to `i16`.
fn ape_pcm_to_i16(
    data: &[u8],
    bits_per_sample: u16,
    is_signed_8bit: bool,
) -> Result<Vec<i16>, String> {
    let bps = (bits_per_sample / 8) as usize;
    if bps == 0 || data.len() % bps != 0 {
        return Err(format!(
            "malformed APE PCM (bits={bits_per_sample}, len={})",
            data.len()
        ));
    }

    let n = data.len() / bps;
    let mut out = Vec::with_capacity(n);

    match bits_per_sample {
        8 => {
            for &b in data {
                let v = if is_signed_8bit {
                    (b as i8) as i16
                } else {
                    b as i16 - 128
                };
                out.push(v.wrapping_mul(256));
            }
        }
        16 => {
            for b in data.chunks_exact(2) {
                out.push(i16::from_le_bytes([b[0], b[1]]));
            }
        }
        24 => {
            for b in data.chunks_exact(3) {
                let mut v = (b[0] as i32) | ((b[1] as i32) << 8) | ((b[2] as i32) << 16);
                if v & 0x80_0000 != 0 {
                    v |= !0xff_ffff; // sign-extend 24-bit → 32-bit
                }
                out.push((v >> 8) as i16);
            }
        }
        32 => {
            for b in data.chunks_exact(4) {
                let v = i32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                out.push((v >> 16) as i16);
            }
        }
        other => return Err(format!("unsupported APE bit depth {other}")),
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skip_back_borrows_a_second_with_a_valid_fraction() {
        let t = skip_back_a_tiny_bit(Time {
            seconds: 10,
            frac: 0.5,
        });
        assert_eq!(t.seconds, 10);
        assert!((t.frac - 0.4999).abs() < 1e-9);

        let t = skip_back_a_tiny_bit(Time {
            seconds: 10,
            frac: 0.0,
        });
        assert_eq!(t.seconds, 9);
        assert!(t.frac >= 0.0 && t.frac < 1.0, "frac = {}", t.frac);
        assert!((t.frac - 0.9999).abs() < 1e-9);

        let t = skip_back_a_tiny_bit(Time {
            seconds: 0,
            frac: 0.0,
        });
        assert_eq!((t.seconds, t.frac), (0, 0.0));
    }

    #[test]
    fn ape_pcm_conversion_per_bit_depth() {
        // 8-bit unsigned: 0x80 is silence.
        assert_eq!(
            ape_pcm_to_i16(&[0x80, 0xFF, 0x00], 8, false).unwrap(),
            vec![0, 127 * 256, -128 * 256]
        );
        // 8-bit signed.
        assert_eq!(
            ape_pcm_to_i16(&[0x01, 0xFF], 8, true).unwrap(),
            vec![256, -256]
        );
        // 16-bit little endian.
        assert_eq!(
            ape_pcm_to_i16(&[0x34, 0x12, 0xFF, 0xFF], 16, false).unwrap(),
            vec![0x1234, -1]
        );
        // 24-bit: top 16 bits, sign-extended.
        assert_eq!(
            ape_pcm_to_i16(&[0x00, 0x34, 0x12, 0x00, 0x00, 0x80], 24, false).unwrap(),
            vec![0x1234, i16::MIN]
        );
        // 32-bit: top 16 bits.
        assert_eq!(
            ape_pcm_to_i16(&[0, 0, 0x34, 0x12], 32, false).unwrap(),
            vec![0x1234]
        );
    }

    #[test]
    fn ape_pcm_rejects_malformed_input() {
        assert!(ape_pcm_to_i16(&[0, 0, 0], 16, false).is_err()); // not a multiple
        assert!(ape_pcm_to_i16(&[0], 4, false).is_err()); // bps rounds to 0
        assert!(ape_pcm_to_i16(&[0; 5], 40, false).is_err()); // unsupported depth
    }

    #[test]
    fn wavpack_audio_strips_leading_and_trailing_tags() {
        let mut file = b"ID3junk".to_vec();
        file.extend_from_slice(b"wvpk-block-1-wvpk-block-2");
        file.extend_from_slice(b"APETAGEX-footer");
        assert_eq!(wavpack_audio(&file), b"wvpk-block-1-wvpk-block-2");
        // No tags: unchanged.
        assert_eq!(wavpack_audio(b"wvpkdata"), b"wvpkdata");
        // No magic at all: whole input (the decoder will report the error).
        assert_eq!(wavpack_audio(b"garbage"), b"garbage");
    }

    #[test]
    fn decoder_reports_missing_and_garbage_files_as_errors() {
        let t = crate::paths::test_util::TempDir::new("decoder");
        let missing = t.path().join("gone.flac");
        assert!(Decoder::new(missing.to_str().unwrap()).is_err());
        for ext in ["flac", "mp3", "opus", "wv", "ape"] {
            let f = t.path().join(format!("junk.{ext}"));
            std::fs::write(&f, b"definitely not audio").unwrap();
            assert!(
                Decoder::new(f.to_str().unwrap()).is_err(),
                "garbage .{ext} must fail cleanly, not panic"
            );
        }
    }

    #[test]
    fn decodes_a_generated_wav_and_seeks() {
        // 0.5 s of 8 kHz stereo 16-bit PCM: left = +1000, right = -1000.
        let rate = 8_000u32;
        let frames = rate / 2;
        let mut data = Vec::new();
        for _ in 0..frames {
            data.extend_from_slice(&1000i16.to_le_bytes());
            data.extend_from_slice(&(-1000i16).to_le_bytes());
        }
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&2u16.to_le_bytes()); // channels
        wav.extend_from_slice(&rate.to_le_bytes());
        wav.extend_from_slice(&(rate * 4).to_le_bytes());
        wav.extend_from_slice(&4u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);

        let t = crate::paths::test_util::TempDir::new("decoder-wav");
        let f = t.path().join("tone.wav");
        std::fs::write(&f, &wav).unwrap();

        let mut d = Decoder::new(f.to_str().unwrap()).unwrap();
        assert_eq!(d.channels(), 2);
        assert_eq!(d.sample_rate(), rate);
        let dur = d.total_duration().unwrap();
        assert!((dur.as_secs_f64() - 0.5).abs() < 0.01, "{dur:?}");
        assert_eq!(d.next(), Some(1000));
        assert_eq!(d.next(), Some(-1000));

        d.try_seek(Duration::from_millis(250)).unwrap();
        // Channel alignment is preserved after a seek.
        assert_eq!(d.next(), Some(1000));
        let rest: Vec<i16> = d.collect();
        let expected = (frames as usize / 2) * 2 - 1;
        assert!(
            rest.len().abs_diff(expected) <= 4,
            "{} vs {expected}",
            rest.len()
        );

        // Seeking to (or past) the end must not error or panic.
        let mut d = Decoder::new(f.to_str().unwrap()).unwrap();
        d.try_seek(dur).unwrap();
        assert!(d.count() < 64);
    }
}
