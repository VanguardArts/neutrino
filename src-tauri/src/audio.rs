//! The audio playback engine.
//!
//! Playback goes through `rodio`, which decodes with `symphonia` and outputs
//! via `cpal` — WASAPI on Windows, CoreAudio on macOS, and ALSA (through
//! PipeWire/PulseAudio) on Linux. No external binaries are spawned.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::Duration;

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
}

pub struct Player {
    sink: Sink,
    // `_stream` must stay alive for the audio device to keep producing sound.
    _stream: OwnedStream,
    current_path: Option<PathBuf>,
    current_duration: Option<Duration>,
    analyzer: crate::spectrum::Analyzer,
    eq: crate::eq::EqState,
}

impl Player {
    pub fn new() -> Result<Self, String> {
        let (stream, handle) =
            OutputStream::try_default().map_err(|e| format!("open audio device: {e}"))?;
        let sink = Sink::try_new(&handle).map_err(|e| format!("create audio sink: {e}"))?;
        Ok(Self {
            sink,
            _stream: OwnedStream(stream),
            current_path: None,
            current_duration: None,
            analyzer: crate::spectrum::Analyzer::new(),
            eq: crate::eq::EqState::new(),
        })
    }

    pub fn play(&mut self, path: &str) -> Result<(), String> {
        let file = File::open(path).map_err(|e| format!("open file: {e}"))?;
        // Direct symphonia decoder; the extension hint helps probe MP4/M4A.
        let extension = Path::new(path).extension().and_then(|e| e.to_str());
        let source = crate::decoder::Decoder::new(file, extension).map_err(|e| format!("decode: {e}"))?;
        let duration = source.total_duration();
        let sample_rate = source.sample_rate();

        // Reset the visualizer and re-wrap the decoder so its samples feed it.
        self.analyzer.reset(sample_rate);
        let tapped = crate::spectrum::TapSource::new(source, self.analyzer.clone());
        let eq = crate::eq::EqualizerSource::new(tapped, self.eq.gains_arc(), self.eq.enabled_arc());

        self.sink.stop();
        self.sink.append(eq);
        self.sink.play();

        self.current_path = Some(PathBuf::from(path));
        self.current_duration = duration;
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
        self.current_path = None;
        self.current_duration = None;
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

    pub fn eq(&self) -> (Vec<f32>, bool) {
        (self.eq.gains().to_vec(), self.eq.enabled())
    }

    pub fn spectrum(&self) -> crate::spectrum::SpectrumFrame {
        self.analyzer.frame()
    }

    pub fn state(&self) -> PlayerState {
        let duration_secs = self.current_duration.map(|d| d.as_secs_f64()).unwrap_or(0.0);
        let position_secs = if self.current_path.is_some() {
            self.sink.get_pos().as_secs_f64()
        } else {
            0.0
        };
        PlayerState {
            path: self
                .current_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            position_secs,
            duration_secs,
            paused: self.sink.is_paused(),
            playing: self.current_path.is_some() && !self.sink.is_paused() && !self.sink.empty(),
            volume: self.sink.volume(),
        }
    }
}
