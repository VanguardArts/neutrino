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
    window: Vec<f32>,
    window_pos: usize,
    wave_hist: Vec<f32>,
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
                wave_hist: Vec::with_capacity(WAVE),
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
        g.window.fill(0.0);
        g.window_pos = 0;
        g.wave_hist.clear();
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
        if g.wave_hist.len() >= WAVE {
            g.wave_hist.remove(0);
        }
        g.wave_hist.push(s);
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
    for i in 0..n {
        let idx = (g.window_pos + i) % n;
        let w = 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (n - 1) as f32).cos());
        g.buf[i] = Complex::new(g.window[idx] * w, 0.0);
    }
    g.fft.process(&mut g.buf);

    let edges = band_edges(g.sample_rate);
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
    let hist = &g.wave_hist;
    let start = hist.len().saturating_sub(WAVE);
    g.wave.fill(0.0);
    for (i, v) in hist[start..].iter().enumerate() {
        g.wave[i] = *v;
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
