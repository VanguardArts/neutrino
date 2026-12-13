//! A 10-band equalizer, applied to the PCM stream as a cascade of RBJ peaking
//! biquad filters. Gains live in an `Arc<Mutex<...>>` shared with the audio
//! thread, so the webview can reshape the EQ while a track plays without
//! restarting playback.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rodio::source::SeekError;
use rodio::Source;

/// Number of fixed bands.
pub const EQ_BANDS: usize = 10;
/// Centre frequencies (Hz), roughly one octave apart.
pub const EQ_FREQS: [f32; EQ_BANDS] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

/// Q is chosen for ~1-octave-wide bands (a typical graphic EQ).
const Q: f32 = std::f32::consts::SQRT_2;

/// The EQ settings as sent to the webview.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EqSettings {
    pub gains: Vec<f32>,
    pub enabled: bool,
}

/// Shared, thread-safe EQ settings. `clone` is cheap (it clones the `Arc`s).
#[derive(Clone)]
pub struct EqState {
    gains: Arc<Mutex<[f32; EQ_BANDS]>>,
    enabled: Arc<AtomicBool>,
}

impl Default for EqState {
    fn default() -> Self {
        Self::new()
    }
}

impl EqState {
    pub fn new() -> Self {
        Self {
            gains: Arc::new(Mutex::new([0.0; EQ_BANDS])),
            enabled: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Update the whole EQ. `gains` are per-band values in dB.
    pub fn set(&self, gains: [f32; EQ_BANDS], enabled: bool) {
        if let Ok(mut g) = self.gains.lock() {
            *g = gains;
        }
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    pub fn gains(&self) -> [f32; EQ_BANDS] {
        self.gains.lock().map(|g| *g).unwrap_or([0.0; EQ_BANDS])
    }

    pub fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn gains_arc(&self) -> Arc<Mutex<[f32; EQ_BANDS]>> {
        self.gains.clone()
    }

    pub fn enabled_arc(&self) -> Arc<AtomicBool> {
        self.enabled.clone()
    }
}

/// A second-order biquad (transposed direct form II), `Copy` for array init.
#[derive(Clone, Copy)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

const IDENTITY: Biquad = Biquad {
    b0: 1.0,
    b1: 0.0,
    b2: 0.0,
    a1: 0.0,
    a2: 0.0,
};

/// RBJ "peaking EQ" coefficients. Near-zero gain yields an identity filter.
#[inline]
fn peaking(f0: f32, fs: f32, gain_db: f32, q: f32) -> Biquad {
    if gain_db.abs() < 0.05 {
        return IDENTITY;
    }
    let a = 10f32.powf(gain_db / 40.0);
    let w0 = 2.0 * std::f32::consts::PI * (f0 / fs).clamp(0.0, 0.5);
    let alpha = w0.sin() / (2.0 * q);
    let cw = w0.cos();
    let b0 = 1.0 + alpha * a;
    let b1 = -2.0 * cw;
    let b2 = 1.0 - alpha * a;
    let a0 = 1.0 + alpha / a;
    let a1 = -2.0 * cw;
    let a2 = 1.0 - alpha / a;
    Biquad {
        b0: b0 / a0,
        b1: b1 / a0,
        b2: b2 / a0,
        a1: a1 / a0,
        a2: a2 / a0,
    }
}

/// Wraps an `i16` source, applying the EQ. Coefficients are rebuilt lazily
/// whenever the shared gains change.
pub struct EqualizerSource<S: Source<Item = i16>> {
    inner: S,
    channels: usize,
    sample_rate: u32,
    gains: Arc<Mutex<[f32; EQ_BANDS]>>,
    enabled: Arc<AtomicBool>,
    cached: Option<[f32; EQ_BANDS]>,
    coeffs: Vec<[Biquad; EQ_BANDS]>,
    states: Vec<[[f32; 2]; EQ_BANDS]>,
    idx: usize,
}

impl<S: Source<Item = i16>> EqualizerSource<S> {
    pub fn new(inner: S, gains: Arc<Mutex<[f32; EQ_BANDS]>>, enabled: Arc<AtomicBool>) -> Self {
        let channels = (inner.channels() as usize).max(1);
        let sample_rate = inner.sample_rate();
        Self {
            inner,
            channels,
            sample_rate,
            gains,
            enabled,
            cached: None,
            coeffs: vec![[IDENTITY; EQ_BANDS]; channels],
            states: vec![[[0.0f32; 2]; EQ_BANDS]; channels],
            idx: 0,
        }
    }

    #[inline]
    fn refresh(&mut self) {
        let g = match self.gains.lock() {
            Ok(g) => *g,
            Err(_) => return,
        };
        if self.cached == Some(g) {
            return;
        }
        let fs = self.sample_rate.max(1) as f32;
        for ch in 0..self.channels {
            for (b, &f0) in EQ_FREQS.iter().enumerate() {
                self.coeffs[ch][b] = peaking(f0, fs, g[b], Q);
            }
        }
        self.cached = Some(g);
    }
}

impl<S: Source<Item = i16>> Iterator for EqualizerSource<S> {
    type Item = i16;

    fn next(&mut self) -> Option<i16> {
        let raw = self.inner.next()?;
        let ch = self.idx % self.channels;
        self.idx += 1;

        if !self.enabled.load(Ordering::Relaxed) {
            return Some(raw);
        }
        self.refresh();

        let x = raw as f32 / 32768.0;
        let mut y = x;
        if self.coeffs[ch].iter().all(|c| c.b0 == 1.0 && c.b1 == 0.0) {
            return Some(raw); // flat — skip filtering
        }
        for b in 0..EQ_BANDS {
            let c = self.coeffs[ch][b];
            let z = &mut self.states[ch][b];
            let out = c.b0 * y + z[0];
            z[0] = c.b1 * y - c.a1 * out + z[1];
            z[1] = c.b2 * y - c.a2 * out;
            y = out;
        }
        let v = (y * 32768.0).round().clamp(-32768.0, 32767.0);
        Some(v as i16)
    }
}

impl<S: Source<Item = i16>> Source for EqualizerSource<S> {
    fn current_frame_len(&self) -> Option<usize> {
        self.inner.current_frame_len()
    }

    fn channels(&self) -> u16 {
        self.inner.channels()
    }

    fn sample_rate(&self) -> u32 {
        self.inner.sample_rate()
    }

    fn total_duration(&self) -> Option<std::time::Duration> {
        self.inner.total_duration()
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        // Clear filter state so a seek doesn't ring from stale samples.
        for ch in &mut self.states {
            for z in ch {
                z[0] = 0.0;
                z[1] = 0.0;
            }
        }
        self.idx = 0;
        self.inner.try_seek(pos)
    }
}
