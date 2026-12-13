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

/// Bands whose centre is at or above this fraction of the sample rate are
/// bypassed. At ω₀ → π the RBJ peaking filter degenerates (α = sin ω₀ / 2Q → 0
/// puts both poles on the unit circle), so e.g. the 16 kHz band on a 32 kHz or
/// 22.05 kHz file would ring or blow up instead of shaping anything audible.
const MAX_CENTRE_RATIO: f32 = 0.45;

/// RBJ "peaking EQ" coefficients. Near-zero gain, or a centre frequency too
/// close to Nyquist, yields an identity filter.
#[inline]
fn peaking(f0: f32, fs: f32, gain_db: f32, q: f32) -> Biquad {
    if gain_db.abs() < 0.05 || fs.is_nan() || fs <= 0.0 || f0 >= MAX_CENTRE_RATIO * fs {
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

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;
    use std::f32::consts::PI;

    /// |H(e^{jω})| of one biquad at frequency `f` for sample rate `fs`.
    fn magnitude(c: Biquad, f: f32, fs: f32) -> f32 {
        let w = 2.0 * PI * f / fs;
        let (c1, s1) = (w.cos(), w.sin());
        let (c2, s2) = ((2.0 * w).cos(), (2.0 * w).sin());
        let num_re = c.b0 + c.b1 * c1 + c.b2 * c2;
        let num_im = -(c.b1 * s1 + c.b2 * s2);
        let den_re = 1.0 + c.a1 * c1 + c.a2 * c2;
        let den_im = -(c.a1 * s1 + c.a2 * s2);
        ((num_re * num_re + num_im * num_im) / (den_re * den_re + den_im * den_im)).sqrt()
    }

    fn db(x: f32) -> f32 {
        20.0 * x.log10()
    }

    #[test]
    fn peaking_hits_the_requested_gain_at_centre_and_unity_far_away() {
        let fs = 44_100.0;
        for &g in &[-12.0f32, -6.0, 3.0, 12.0] {
            let c = peaking(1000.0, fs, g, Q);
            assert!((db(magnitude(c, 1000.0, fs)) - g).abs() < 0.05, "gain {g}");
            // DC and near-Nyquist stay ~unity for a mid band.
            assert!(db(magnitude(c, 1.0, fs)).abs() < 0.1);
            assert!(db(magnitude(c, 21_000.0, fs)).abs() < 0.5);
        }
    }

    #[test]
    fn near_zero_gain_is_identity() {
        let c = peaking(1000.0, 44_100.0, 0.01, Q);
        assert_eq!((c.b0, c.b1, c.b2, c.a1, c.a2), (1.0, 0.0, 0.0, 0.0, 0.0));
    }

    #[test]
    fn bands_near_or_above_nyquist_are_bypassed() {
        // 16 kHz on a 32 kHz file used to land exactly on Nyquist.
        for fs in [32_000.0f32, 22_050.0, 16_000.0, 8_000.0] {
            let c = peaking(16_000.0, fs, 12.0, Q);
            assert_eq!(c.b0, 1.0, "fs = {fs}");
            assert_eq!(c.a1, 0.0, "fs = {fs}");
        }
        // Still active where it is meaningful.
        assert_ne!(peaking(16_000.0, 44_100.0, 12.0, Q).b0, 1.0);
        assert_ne!(peaking(16_000.0, 48_000.0, 12.0, Q).b0, 1.0);
        // Degenerate sample rate.
        assert_eq!(peaking(1000.0, 0.0, 6.0, Q).b0, 1.0);
    }

    #[test]
    fn all_coefficients_are_stable_for_common_rates() {
        // Poles inside the unit circle ⇔ |a2| < 1 and |a1| < 1 + a2.
        for fs in [
            8_000.0f32, 16_000.0, 22_050.0, 32_000.0, 44_100.0, 48_000.0, 96_000.0,
        ] {
            for &f0 in EQ_FREQS.iter() {
                for g in [-12.0f32, 12.0] {
                    let c = peaking(f0, fs, g, Q);
                    assert!(c.a2.abs() < 1.0, "fs {fs} f0 {f0} g {g}");
                    assert!(c.a1.abs() < 1.0 + c.a2, "fs {fs} f0 {f0} g {g}");
                }
            }
        }
    }

    fn eq_over(
        samples: Vec<i16>,
        channels: u16,
        gains: [f32; EQ_BANDS],
        enabled: bool,
    ) -> Vec<i16> {
        let state = EqState::new();
        state.set(gains, enabled);
        let src = SamplesBuffer::new(channels, 44_100, samples);
        EqualizerSource::new(src, state.gains_arc(), state.enabled_arc()).collect()
    }

    #[test]
    fn disabled_or_flat_eq_is_bit_exact_passthrough() {
        let input: Vec<i16> = (0..2000).map(|i| ((i * 37) % 2000 - 1000) as i16).collect();
        let mut loud = [0.0; EQ_BANDS];
        loud[3] = 12.0;
        assert_eq!(eq_over(input.clone(), 2, loud, false), input);
        assert_eq!(eq_over(input.clone(), 2, [0.0; EQ_BANDS], true), input);
    }

    #[test]
    fn boosted_eq_changes_signal_and_stays_in_range() {
        // Full-scale 125 Hz sine with +12 dB at 125 Hz: must clip, not wrap.
        let input: Vec<i16> = (0..4410)
            .map(|n| ((2.0 * PI * 125.0 * n as f32 / 44_100.0).sin() * 30_000.0) as i16)
            .collect();
        let mut g = [0.0; EQ_BANDS];
        g[2] = 12.0;
        let out = eq_over(input.clone(), 1, g, true);
        assert_eq!(out.len(), input.len());
        assert_ne!(out, input);
        let peak = out.iter().map(|v| v.unsigned_abs()).max().unwrap();
        assert_eq!(peak, 32_768, "expected hard clipping at full scale");
    }

    #[test]
    fn eq_state_round_trips() {
        let s = EqState::default();
        assert_eq!(s.gains(), [0.0; EQ_BANDS]);
        assert!(!s.enabled());
        let mut g = [0.0; EQ_BANDS];
        g[0] = 4.0;
        s.set(g, true);
        assert_eq!(s.gains()[0], 4.0);
        assert!(s.enabled());
    }
}
