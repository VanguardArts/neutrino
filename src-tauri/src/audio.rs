//! The audio playback engine.
//!
//! Playback goes through `rodio`, which decodes with `symphonia` and outputs
//! via `cpal` — WASAPI on Windows, CoreAudio on macOS, and ALSA (through
//! PipeWire/PulseAudio) on Linux. No external binaries are spawned.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rodio::source::SeekError;
use rodio::{OutputStream, Sink, Source};

/// `rodio::OutputStream` wraps a `cpal::Stream`, which is marked `!Send`/
/// `!Sync` via a `PhantomData<*mut ()>`. In practice the stream is only ever
/// owned by our background audio thread and used from there, and cpal's streams
/// are thread-safe on every platform we target (Linux/Windows/macOS). We assert
/// that with an explicit `unsafe impl`, which lets us store the stream in
/// Tauri's `Send + Sync` managed state.
// The inner stream is deliberately never read: holding it keeps the audio
// device alive for the lifetime of `Player`.
#[allow(dead_code)]
struct OwnedStream(OutputStream);
// SAFETY: `OutputStream` is only accessed from the audio thread; cpal streams
// are safe to share across threads on Linux, Windows, and macOS.
unsafe impl Send for OwnedStream {}
unsafe impl Sync for OwnedStream {}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerState {
    pub path: Option<String>,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub paused: bool,
    pub playing: bool,
    pub volume: f32,
    /// Number of sources queued in the sink *after* the currently-playing one
    /// (0 when nothing is prerolled for gapless playback).
    pub queue_depth: usize,
}

/// How ReplayGain is applied to playback. `Off` ignores the tags entirely;
/// `Track`/`Album` apply the corresponding gain tags (plus the pre-amp).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReplayGainMode {
    Off,
    Track,
    Album,
}

impl ReplayGainMode {
    pub fn as_str(self) -> &'static str {
        match self {
            ReplayGainMode::Off => "off",
            ReplayGainMode::Track => "track",
            ReplayGainMode::Album => "album",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "off" => Some(ReplayGainMode::Off),
            "track" => Some(ReplayGainMode::Track),
            "album" => Some(ReplayGainMode::Album),
            _ => None,
        }
    }
}

/// Multiplies every sample by a constant gain factor. Unlike rodio's
/// `amplify`, it clamps into the `i16` range to avoid wrap/clip surprises, and
/// it implements `try_seek` by delegating (so seeking keeps working through any
/// chain of wrappers).
pub struct GainSource<S: Source<Item = i16>> {
    inner: S,
    factor: f32,
}

impl<S: Source<Item = i16>> GainSource<S> {
    pub fn new(inner: S, factor: f32) -> Self {
        Self { inner, factor }
    }
}

impl<S: Source<Item = i16>> Iterator for GainSource<S> {
    type Item = i16;

    fn next(&mut self) -> Option<i16> {
        let sample = self.inner.next()?;
        if self.factor == 1.0 {
            return Some(sample);
        }
        let scaled = (sample as f32 * self.factor).round().clamp(-32768.0, 32767.0);
        Some(scaled as i16)
    }
}

impl<S: Source<Item = i16>> Source for GainSource<S> {
    fn current_frame_len(&self) -> Option<usize> {
        self.inner.current_frame_len()
    }

    fn channels(&self) -> u16 {
        self.inner.channels()
    }

    fn sample_rate(&self) -> u32 {
        self.inner.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.inner.try_seek(pos)
    }
}

/// The fully-wrapped source chain appended to the sink: decoder → spectrum tap
/// → equalizer → replay-gain. Kept as a concrete type so it can be appended
/// directly (rodio's `Source` is `Sized`, so it cannot be boxed as a trait
/// object and still satisfy `Sink::append`).
type TrackSource = GainSource<crate::eq::EqualizerSource<crate::spectrum::TapSource<crate::decoder::Decoder>>>;

pub struct Player {
    sink: Sink,
    // `_stream` must stay alive for the audio device to keep producing sound.
    _stream: OwnedStream,
    // Sources appended to the sink, in play order, and their known durations.
    // We can derive which source is currently audible from `sink.len()`
    // (`queue.len() - sink.len()`), which is what drives gapless reporting.
    queue: Vec<PathBuf>,
    queue_durations: Vec<Option<Duration>>,
    analyzer: crate::spectrum::Analyzer,
    eq: crate::eq::EqState,
    replay_gain_mode: ReplayGainMode,
    replay_gain_preamp: f32,
}

impl Player {
    pub fn new() -> Result<Self, String> {
        let (stream, handle) =
            OutputStream::try_default().map_err(|e| format!("open audio device: {e}"))?;
        let sink = Sink::try_new(&handle).map_err(|e| format!("create audio sink: {e}"))?;
        Ok(Self {
            sink,
            _stream: OwnedStream(stream),
            queue: Vec::new(),
            queue_durations: Vec::new(),
            analyzer: crate::spectrum::Analyzer::new(),
            eq: crate::eq::EqState::new(),
            replay_gain_mode: ReplayGainMode::Off,
            replay_gain_preamp: 0.0,
        })
    }

    /// Builds the full, ready-to-append source chain for one file, along with
    /// its known duration and sample rate. Does *not* touch the sink or the
    /// analyzer, so it is safe to call for a prerolled next track while another
    /// still plays.
    fn build_source(
        &self,
        path: &str,
    ) -> Result<(TrackSource, Option<Duration>, u32), String> {
        let file = File::open(path).map_err(|e| format!("open file: {e}"))?;
        // Direct symphonia decoder; the extension hint helps probe MP4/M4A.
        let extension = Path::new(path).extension().and_then(|e| e.to_str());
        let source =
            crate::decoder::Decoder::new(file, extension).map_err(|e| format!("decode: {e}"))?;
        let duration = source.total_duration();
        let sample_rate = source.sample_rate();

        let tapped = crate::spectrum::TapSource::new(source, self.analyzer.clone());
        let eq = crate::eq::EqualizerSource::new(tapped, self.eq.gains_arc(), self.eq.enabled_arc());

        // ReplayGain: turn the selected tag gain plus the user pre-amp into a
        // linear factor, then apply it as the outermost (last) wrapper so it
        // scales the already-equalized stream.
        let rg = crate::metadata::read_replay_gain(path).unwrap_or_default();
        let gain_db = match self.replay_gain_mode {
            ReplayGainMode::Off => None,
            ReplayGainMode::Track => rg.track_gain_db,
            ReplayGainMode::Album => rg.album_gain_db,
        };
        let factor = match gain_db {
            Some(db) => 10f32.powf((db + self.replay_gain_preamp).clamp(-60.0, 60.0) / 20.0),
            None => 1.0,
        };
        let gain = GainSource::new(eq, factor);

        Ok((gain, duration, sample_rate))
    }

    /// Starts fresh playback of a single track, emptying anything previously
    /// queued.
    pub fn play(&mut self, path: &str) -> Result<(), String> {
        let (source, duration, sample_rate) = self.build_source(path)?;

        self.analyzer.reset(sample_rate);
        self.sink.stop();
        self.queue.clear();
        self.queue_durations.clear();
        self.queue.push(PathBuf::from(path));
        self.queue_durations.push(duration);
        self.sink.append(source);
        self.sink.play();
        Ok(())
    }

    /// Appends the next track to the sink *without* stopping the current one,
    /// so it begins the instant the current track ends (gapless playback). The
    /// frontend keeps one track prerolled ahead by calling this whenever the
    /// sink's queue depth drops below one.
    pub fn enqueue_next(&mut self, path: &str) -> Result<(), String> {
        let (source, duration, _sample_rate) = self.build_source(path)?;
        self.queue.push(PathBuf::from(path));
        self.queue_durations.push(duration);
        self.sink.append(source);
        Ok(())
    }

    pub fn pause(&self) {
        self.sink.pause();
    }

    pub fn resume(&self) {
        self.sink.play();
    }

    pub fn stop(&mut self) {
        self.sink.stop();
        self.queue.clear();
        self.queue_durations.clear();
        self.analyzer.reset(0);
    }

    pub fn seek(&self, secs: f64) -> Result<(), String> {
        let clamped = secs.max(0.0);
        self.sink
            .try_seek(Duration::from_secs_f64(clamped))
            .map_err(|e| format!("seek: {e}"))
    }

    pub fn set_volume(&self, volume: f32) {
        self.sink.set_volume(volume.clamp(0.0, 1.0));
    }

    pub fn set_eq(&self, gains: [f32; crate::eq::EQ_BANDS], enabled: bool) {
        self.eq.set(gains, enabled);
    }

    pub fn set_replay_gain(&mut self, mode: ReplayGainMode, preamp_db: f32) {
        self.replay_gain_mode = mode;
        self.replay_gain_preamp = preamp_db.clamp(-20.0, 20.0);
    }

    pub fn replay_gain(&self) -> (ReplayGainMode, f32) {
        (self.replay_gain_mode, self.replay_gain_preamp)
    }

    pub fn eq(&self) -> (Vec<f32>, bool) {
        (self.eq.gains().to_vec(), self.eq.enabled())
    }

    pub fn spectrum(&self) -> crate::spectrum::SpectrumFrame {
        self.analyzer.frame()
    }

    pub fn state(&self) -> PlayerState {
        let queued = self.sink.len();
        if queued == 0 {
            return PlayerState {
                path: None,
                position_secs: 0.0,
                duration_secs: 0.0,
                paused: self.sink.is_paused(),
                playing: false,
                volume: self.sink.volume(),
                queue_depth: 0,
            };
        }

        // The audible source is the (queue.len() - queued)-th one appended; as
        // the sink consumes a source, `sink.len()` decrements and this index
        // advances, which is how gapless transitions are reported.
        let index = self.queue.len().saturating_sub(queued);
        let path = self
            .queue
            .get(index)
            .map(|p| p.to_string_lossy().into_owned());
        let duration_secs = self
            .queue_durations
            .get(index)
            .copied()
            .flatten()
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);

        PlayerState {
            path,
            position_secs: self.sink.get_pos().as_secs_f64(),
            duration_secs,
            paused: self.sink.is_paused(),
            playing: !self.sink.is_paused() && !self.sink.empty(),
            volume: self.sink.volume(),
            queue_depth: queued.saturating_sub(1),
        }
    }
}
