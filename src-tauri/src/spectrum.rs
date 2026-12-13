//! Live spectrum analysis for the visualizer.
//!
//! Neutrino plays audio natively, so there is no Web Audio `AnalyserNode` to
//! read in the webview. Instead, the decoded PCM stream is tapped, downmixed to
//! mono, and periodically FFT'd to produce the same three signals a browser
//! visualizer expects: log-spaced frequency bands (for the halo and spectrum
//! styles), a time-domain waveform (for the oscilloscope), and a bass level.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use rodio::source::SeekError;
use rodio::Source;
use rustfft::num_complex::Complex;
use rustfft::FftPlanner;

/// Number of log-spaced frequency bands.
pub const BANDS: usize = 64;
/// Number of time-domain samples kept for the oscilloscope.
pub const WAVE: usize = 512;
/// FFT window size (also the analyser `fftSize` equivalent).
const FFT_SIZE: usize = 2048;
/// Samples advanced before recomputing the spectrum (~43 Hz at 44.1 kHz).
const HOP: usize = 1024;

/// A single visualizer frame, sent to the webview.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpectrumFrame {
    /// 64 log-spaced band magnitudes, 0.0–1.0.
    pub bands: Vec<f32>,
    /// 512 time-domain samples, -1.0–1.0.
    pub wave: Vec<f32>,
    /// Low-frequency energy, 0.0–1.0.
    pub bass: f32,
    /// Sample rate of the current track (0 when nothing is loaded).
    pub sample_rate: u32,
}

/// Shared, thread-safe spectrum state. `clone` is cheap (it clones the `Arc`).
#[derive(Clone)]
pub struct Analyzer {
    inner: Arc<Mutex<Inner>>,
}

struct Inner {
    sample_rate: u32,
    /// Circular buffer of the last `FFT_SIZE` mono samples.
    window: Vec<f32>,
    window_pos: usize,
    /// Precomputed Hann coefficients (computing 2 048 `cos()` per hop on the
    /// audio thread was wasted work).
    hann: Vec<f32>,
    /// Band edges for `sample_rate`, recomputed only on `reset`.
    edges: [(usize, usize); BANDS],
    /// Circular buffer of the last `WAVE` samples for the oscilloscope.
    /// (Was a `Vec` with `remove(0)`: O(WAVE) per sample on the audio thread.)
    wave_ring: Vec<f32>,
    wave_pos: usize,
    wave_len: usize,
    fft: Arc<dyn rustfft::Fft<f32>>,
    buf: Vec<Complex<f32>>,
    bands: Vec<f32>,
    wave: Vec<f32>,
    bass: f32,
    pending: usize,
}

impl Analyzer {
    pub fn new() -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);
        Self {
            inner: Arc::new(Mutex::new(Inner {
                sample_rate: 0,
                window: vec![0.0; FFT_SIZE],
                window_pos: 0,
                hann: hann_window(FFT_SIZE),
                edges: [(0, 0); BANDS],
                wave_ring: vec![0.0; WAVE],
                wave_pos: 0,
                wave_len: 0,
                fft,
                buf: vec![Complex::new(0.0, 0.0); FFT_SIZE],
                bands: vec![0.0; BANDS],
                wave: vec![0.0; WAVE],
                bass: 0.0,
                pending: 0,
            })),
        }
    }

    /// (Re)configure for a new track. Clears any lingering state.
    pub fn reset(&self, sample_rate: u32) {
        let mut g = self.inner.lock().expect("spectrum lock poisoned");
        g.sample_rate = sample_rate;
        if sample_rate > 0 {
            g.edges = band_edges(sample_rate);
        }
        g.window.fill(0.0);
        g.window_pos = 0;
        g.wave_ring.fill(0.0);
        g.wave_pos = 0;
        g.wave_len = 0;
        g.bands.fill(0.0);
        g.wave.fill(0.0);
        g.bass = 0.0;
        g.pending = 0;
    }

    /// Feed one mono sample (already normalized to -1.0..=1.0).
    pub fn push(&self, sample: f32) {
        let mut g = self.inner.lock().expect("spectrum lock poisoned");
        let s = sample.clamp(-1.0, 1.0);
        let pos = g.window_pos;
        g.window[pos] = s;
        g.window_pos = (pos + 1) % FFT_SIZE;
        let wp = g.wave_pos;
        g.wave_ring[wp] = s;
        g.wave_pos = (wp + 1) % WAVE;
        g.wave_len = (g.wave_len + 1).min(WAVE);
        g.pending += 1;
        if g.pending >= HOP {
            g.pending = 0;
            analyze(&mut g);
        }
    }

    /// The most recent frame (all zeros if nothing has played yet).
    pub fn frame(&self) -> SpectrumFrame {
        let g = self.inner.lock().expect("spectrum lock poisoned");
        SpectrumFrame {
            bands: g.bands.clone(),
            wave: g.wave.clone(),
            bass: g.bass,
            sample_rate: g.sample_rate,
        }
    }
}

/// Symmetric Hann window of length `n`.
fn hann_window(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (n - 1) as f32).cos()))
        .collect()
}

/// Log-spaced band edges (in FFT bins) from ~30 Hz to ~15 kHz.
fn band_edges(sample_rate: u32) -> [(usize, usize); BANDS] {
    let bin_hz = sample_rate as f64 / FFT_SIZE as f64;
    let lo = (30.0 / bin_hz).round().max(1.0) as usize;
    let hi = ((15000.0 / bin_hz).round() as usize)
        .min(FFT_SIZE / 2 - 1)
        .max(lo + 1);
    let mut edges = [(0usize, 0usize); BANDS];
    let mut prev = lo;
    let ratio = hi as f64 / lo as f64;
    for (b, edge) in edges.iter_mut().enumerate() {
        let end = (lo as f64 * ratio.powf((b + 1) as f64 / BANDS as f64)).round() as usize;
        let start = prev;
        let stop = (start + 1).max(end).min(FFT_SIZE / 2);
        *edge = (start, stop);
        prev = stop;
    }
    edges
}

/// A `rodio::Source` wrapper that taps the decoded PCM into an [`Analyzer`]
/// while passing samples through unchanged. Channels are downmixed to mono.
pub struct TapSource<S: Source<Item = i16>> {
    inner: S,
    analyzer: Analyzer,
    channels: u32,
    acc: f32,
    acc_count: u32,
}

impl<S: Source<Item = i16>> TapSource<S> {
    pub fn new(inner: S, analyzer: Analyzer) -> Self {
        let channels = inner.channels() as u32;
        Self {
            inner,
            analyzer,
            channels: channels.max(1),
            acc: 0.0,
            acc_count: 0,
        }
    }
}

impl<S: Source<Item = i16>> Iterator for TapSource<S> {
    type Item = i16;

    fn next(&mut self) -> Option<i16> {
        let s = self.inner.next()?;
        self.acc += s as f32 / 32768.0;
        self.acc_count += 1;
        if self.acc_count >= self.channels {
            let mono = self.acc / self.channels as f32;
            self.analyzer.push(mono);
            self.acc = 0.0;
            self.acc_count = 0;
        }
        Some(s)
    }
}

impl<S: Source<Item = i16>> Source for TapSource<S> {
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

/// Recomputes bands + wave + bass from the current window, in place.
fn analyze(g: &mut Inner) {
    if g.sample_rate == 0 {
        return;
    }
    // Reorder the circular window into oldest→newest and apply a Hann window.
    let n = FFT_SIZE;
    let Inner {
        window,
        window_pos,
        hann,
        buf,
        ..
    } = g;
    for (i, slot) in buf.iter_mut().enumerate() {
        let idx = (*window_pos + i) % n;
        *slot = Complex::new(window[idx] * hann[i], 0.0);
    }
    g.fft.process(&mut g.buf);

    let edges = g.edges;
    for (b, (start, stop)) in edges.iter().enumerate() {
        let mut m = 0.0f32;
        for k in *start..*stop {
            let mag = g.buf[k].norm();
            if mag > m {
                m = mag;
            }
        }
        // Hann + full-scale sine peaks near FFT_SIZE/4; normalize to ~0..1.
        let v = (m / (FFT_SIZE as f32 / 4.0)).sqrt();
        g.bands[b] = v.clamp(0.0, 1.0);
    }

    // Time-domain trace (most recent WAVE samples, oldest first).
    // (Same layout as before: oldest first, zero-padded at the end when
    // fewer than WAVE samples have arrived.)
    let Inner {
        wave_ring,
        wave_pos,
        wave_len,
        wave,
        ..
    } = g;
    wave.fill(0.0);
    if *wave_len < WAVE {
        wave[..*wave_len].copy_from_slice(&wave_ring[..*wave_len]);
    } else {
        let tail = WAVE - *wave_pos;
        wave[..tail].copy_from_slice(&wave_ring[*wave_pos..]);
        wave[tail..].copy_from_slice(&wave_ring[..*wave_pos]);
    }

    // Bass = mean of the lowest few bands.
    let low = 6.min(BANDS);
    let b = &g.bands;
    let mut sum = 0.0;
    for v in b.iter().take(low) {
        sum += *v;
    }
    g.bass = (sum / low as f32).clamp(0.0, 1.0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;
    use std::f32::consts::PI;

    #[test]
    fn hann_window_shape() {
        let w = hann_window(FFT_SIZE);
        assert_eq!(w.len(), FFT_SIZE);
        assert!(w[0].abs() < 1e-6);
        assert!(w[FFT_SIZE - 1].abs() < 1e-6);
        // Symmetric, peak 1.0 in the middle, all within [0, 1].
        for i in 0..FFT_SIZE / 2 {
            assert!(
                (w[i] - w[FFT_SIZE - 1 - i]).abs() < 1e-5,
                "asymmetric at {i}"
            );
        }
        let peak = w.iter().cloned().fold(0.0f32, f32::max);
        assert!((peak - 1.0).abs() < 1e-5);
        assert!(w.iter().all(|&v| (0.0..=1.0).contains(&v)));
    }

    #[test]
    fn band_edges_are_contiguous_and_in_range() {
        for rate in [8_000u32, 22_050, 44_100, 48_000, 96_000, 192_000] {
            let e = band_edges(rate);
            for (b, &(start, stop)) in e.iter().enumerate() {
                assert!(start < stop || stop == FFT_SIZE / 2, "rate {rate} band {b}");
                assert!(stop <= FFT_SIZE / 2, "rate {rate} band {b}");
                if b > 0 {
                    assert_eq!(start, e[b - 1].1, "gap at rate {rate} band {b}");
                }
            }
            assert!(e[0].0 >= 1, "DC bin must be excluded");
        }
    }

    fn sine(freq: f32, rate: u32, n: usize, amp: f32) -> impl Iterator<Item = f32> {
        (0..n).map(move |i| (2.0 * PI * freq * i as f32 / rate as f32).sin() * amp)
    }

    #[test]
    fn a_sine_peaks_in_the_band_containing_its_frequency() {
        let rate = 44_100;
        let a = Analyzer::new();
        a.reset(rate);
        for s in sine(1000.0, rate, FFT_SIZE * 2, 0.9) {
            a.push(s);
        }
        let f = a.frame();
        assert_eq!(f.sample_rate, rate);
        let (peak_band, peak) =
            f.bands.iter().enumerate().fold(
                (0, 0.0f32),
                |acc, (i, &v)| if v > acc.1 { (i, v) } else { acc },
            );
        let bin = (1000.0 / (rate as f32 / FFT_SIZE as f32)).round() as usize;
        let (start, stop) = band_edges(rate)[peak_band];
        assert!(
            (start..stop).contains(&bin) || start.abs_diff(bin) <= 1 || stop.abs_diff(bin) <= 1,
            "peak band {peak_band} = {start}..{stop}, expected bin {bin}"
        );
        assert!(peak > 0.5, "peak {peak}");
        assert!(f.bands.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(
            f.bass < 0.2,
            "1 kHz should not register as bass: {}",
            f.bass
        );
    }

    #[test]
    fn silence_and_unconfigured_analyzer_produce_zeros() {
        let a = Analyzer::new();
        for _ in 0..HOP * 2 {
            a.push(0.5); // sample_rate 0 → no analysis
        }
        let f = a.frame();
        assert!(f.bands.iter().all(|&v| v == 0.0));
        assert_eq!(f.sample_rate, 0);

        a.reset(48_000);
        for _ in 0..HOP * 2 {
            a.push(0.0);
        }
        let f = a.frame();
        assert!(f.bands.iter().all(|&v| v == 0.0));
        assert_eq!(f.bass, 0.0);
    }

    #[test]
    fn wave_is_the_latest_samples_oldest_first() {
        let a = Analyzer::new();
        a.reset(44_100);
        let input: Vec<f32> = (0..HOP * 3)
            .map(|i| ((i % 997) as f32 / 997.0) * 2.0 - 1.0)
            .collect();
        for &s in &input {
            a.push(s);
        }
        let f = a.frame();
        assert_eq!(f.wave.len(), WAVE);
        assert_eq!(&f.wave[..], &input[input.len() - WAVE..]);
    }

    #[test]
    fn push_clamps_out_of_range_samples() {
        let a = Analyzer::new();
        a.reset(44_100);
        for _ in 0..HOP {
            a.push(5.0);
        }
        assert!(a.frame().wave.iter().all(|&v| v == 1.0));
    }

    #[test]
    fn tap_source_passes_samples_through_and_downmixes() {
        let a = Analyzer::new();
        a.reset(8_000);
        // Stereo: L = 0.5 FS, R = -0.5 FS → mono 0.
        let samples: Vec<i16> = (0..HOP * 2).flat_map(|_| [16_384i16, -16_384]).collect();
        let src = SamplesBuffer::new(2, 8_000, samples.clone());
        let out: Vec<i16> = TapSource::new(src, a.clone()).collect();
        assert_eq!(out, samples);
        assert!(a.frame().wave.iter().all(|&v| v == 0.0));
    }
}
