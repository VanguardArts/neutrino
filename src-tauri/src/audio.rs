//! The audio playback engine.
//!
//! Playback goes through `rodio`, which decodes with `symphonia` and outputs
//! via `cpal` — WASAPI on Windows, CoreAudio on macOS, and ALSA (through
//! PipeWire/PulseAudio) on Linux. No external binaries are spawned.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use rodio::source::SeekError;
use rodio::{OutputStream, Sink, Source};

/// `rodio::OutputStream` wraps a `cpal::Stream`, which is marked `!Send`/
/// `!Sync` via a `PhantomData<*mut ()>`. The stream is created once in `setup`
/// (on the main thread), stored inside `Player`, and then **never accessed
/// again**. It is only held so the device keeps running, and it is dropped when
/// the app exits. cpal's own audio callback thread does the work. On the
/// platforms we target (ALSA, WASAPI, CoreAudio), moving and sharing an
/// untouched stream handle between threads is sound. We assert that with an
/// explicit `unsafe impl`, which lets us keep it in Tauri's `Send + Sync`
/// managed state.
// The inner stream is deliberately never read: holding it keeps the audio
// device alive for the lifetime of `Player`.
#[allow(dead_code)]
struct OwnedStream(OutputStream);
// SAFETY: the wrapped stream is never read or mutated after construction (see
// above); only its `Drop` runs, once, when `Player` is dropped.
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
    /// Identifies the audible source. Unlike `path`, it also changes when the
    /// same file plays twice in a row.
    pub source_id: Option<u64>,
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

    pub fn parse(s: &str) -> Option<Self> {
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
        let scaled = (sample as f32 * self.factor)
            .round()
            .clamp(-32768.0, 32767.0);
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

/// Ends at once when its flag is set. rodio's sink cannot remove a queued
/// source, so this is how a prerolled track is taken back: the sink still
/// reaches it, finds it empty, and moves straight on to the one after.
pub struct CancelSource<S: Source<Item = i16>> {
    inner: S,
    cancelled: Arc<AtomicBool>,
    started: bool,
}

impl<S: Source<Item = i16>> CancelSource<S> {
    fn new(inner: S, cancelled: Arc<AtomicBool>) -> Self {
        Self {
            inner,
            cancelled,
            started: false,
        }
    }
}

impl<S: Source<Item = i16>> Iterator for CancelSource<S> {
    type Item = i16;

    fn next(&mut self) -> Option<i16> {
        // Checked once: a source that has begun to play always finishes.
        if !self.started {
            if self.cancelled.load(Ordering::Acquire) {
                return None;
            }
            self.started = true;
        }
        self.inner.next()
    }
}

impl<S: Source<Item = i16>> Source for CancelSource<S> {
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
/// → equalizer → replay-gain → cancel switch. Kept as a concrete type so it can
/// be appended directly (rodio's `Source` is `Sized`, so it cannot be boxed as a
/// trait object and still satisfy `Sink::append`).
type TrackSource = CancelSource<
    GainSource<crate::eq::EqualizerSource<crate::spectrum::TapSource<crate::decoder::Decoder>>>,
>;

/// Linear gain for a track: the selected ReplayGain tag plus the pre-amp,
/// clamped to ±60 dB. Tracks without the selected tag (or mode `Off`) play at
/// unity gain. The pre-amp applies only together with a tag.
pub fn replay_gain_factor(
    mode: ReplayGainMode,
    tags: crate::metadata::ReplayGainInfo,
    preamp_db: f32,
) -> f32 {
    let gain_db = match mode {
        ReplayGainMode::Off => None,
        ReplayGainMode::Track => tags.track_gain_db,
        ReplayGainMode::Album => tags.album_gain_db,
    };
    match gain_db {
        Some(db) => 10f32.powf((db + preamp_db).clamp(-60.0, 60.0) / 20.0),
        None => 1.0,
    }
}

/// Index (into the append-order queue) of the source the sink is playing.
/// The sink drops each source once it finishes, so with `queue_len` sources
/// appended and `sink_len` still queued, the first `queue_len - sink_len` have
/// finished.
pub fn audible_index(queue_len: usize, sink_len: usize) -> usize {
    queue_len.saturating_sub(sink_len)
}

/// Opens files for playback. A snapshot of the player's settings, so that slow
/// decoding happens without holding the player lock.
pub struct Loader {
    analyzer: crate::spectrum::Analyzer,
    eq: crate::eq::EqState,
    replay_gain_mode: ReplayGainMode,
    replay_gain_preamp: f32,
}

/// A file that is ready to play.
pub struct Loaded {
    source: TrackSource,
    cancelled: Arc<AtomicBool>,
    path: String,
    duration: Option<Duration>,
    sample_rate: u32,
}

impl Loader {
    /// Builds the full, ready-to-append source chain for one file. Does *not*
    /// touch the sink or the analyzer, so it is safe while a track plays.
    pub fn load(&self, path: &str) -> Result<Loaded, String> {
        // Decoder dispatch is by extension: symphonia for the bulk of formats,
        // dedicated pure-Rust backends for Opus/WavPack/APE.
        let source = crate::decoder::Decoder::new(path).map_err(|e| format!("decode: {e}"))?;
        let duration = source.total_duration();
        let sample_rate = source.sample_rate();

        let tapped = crate::spectrum::TapSource::new(source, self.analyzer.clone());
        let eq =
            crate::eq::EqualizerSource::new(tapped, self.eq.gains_arc(), self.eq.enabled_arc());

        // ReplayGain: turn the selected tag gain plus the user pre-amp into a
        // linear factor, then apply it outside the equalizer so it scales the
        // already-equalized stream.
        let rg = crate::metadata::read_replay_gain(path).unwrap_or_default();
        let factor = replay_gain_factor(self.replay_gain_mode, rg, self.replay_gain_preamp);
        let cancelled = Arc::new(AtomicBool::new(false));
        let source = CancelSource::new(GainSource::new(eq, factor), cancelled.clone());

        Ok(Loaded {
            source,
            cancelled,
            path: path.to_string(),
            duration,
            sample_rate,
        })
    }
}

/// A source appended to the sink.
struct Entry {
    id: u64,
    path: String,
    duration: Option<Duration>,
    cancelled: Arc<AtomicBool>,
}

/// Loading happens in the background, so requests can finish out of order. The
/// UI numbers them, and only the newest one takes effect: `begin_*` registers a
/// request and `finish_*` drops it if a newer one has arrived since.
pub struct Player {
    sink: Sink,
    // `_stream` must stay alive for the audio device to keep producing sound.
    _stream: Option<OwnedStream>,
    // Sources appended to the sink, in play order. We can derive which one is
    // currently audible from `sink.len()` (see `audible_index`), which is what
    // drives gapless reporting.
    entries: Vec<Entry>,
    next_id: u64,
    latest_play: u64,
    latest_next: u64,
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
        Ok(Self::with_sink(sink, Some(OwnedStream(stream))))
    }

    fn with_sink(sink: Sink, stream: Option<OwnedStream>) -> Self {
        Self {
            sink,
            _stream: stream,
            entries: Vec::new(),
            next_id: 1,
            latest_play: 0,
            latest_next: 0,
            analyzer: crate::spectrum::Analyzer::new(),
            eq: crate::eq::EqState::new(),
            replay_gain_mode: ReplayGainMode::Off,
            replay_gain_preamp: 0.0,
        }
    }

    fn loader(&self) -> Loader {
        Loader {
            analyzer: self.analyzer.clone(),
            eq: self.eq.clone(),
            replay_gain_mode: self.replay_gain_mode,
            replay_gain_preamp: self.replay_gain_preamp,
        }
    }

    fn push(&mut self, loaded: Loaded) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        self.entries.push(Entry {
            id,
            path: loaded.path,
            duration: loaded.duration,
            cancelled: loaded.cancelled,
        });
        self.sink.append(loaded.source);
        id
    }

    /// The entry being heard. A cancelled one is passed over at once.
    fn audible(&self) -> Option<&Entry> {
        self.entries
            .iter()
            .skip(audible_index(self.entries.len(), self.sink.len()))
            .find(|e| !e.cancelled.load(Ordering::Acquire))
    }

    /// Registers a play request. `None` when a newer one already arrived.
    pub fn begin_play(&mut self, request: u64) -> Option<Loader> {
        if request < self.latest_play {
            return None;
        }
        self.latest_play = request;
        Some(self.loader())
    }

    /// Whether `request` is still the newest play request.
    pub fn play_is_current(&self, request: u64) -> bool {
        self.latest_play == request
    }

    /// Replaces everything in the sink with `loaded`, starting at `start`.
    /// Returns the new source id, or `None` when the request was superseded.
    pub fn finish_play(
        &mut self,
        request: u64,
        loaded: Loaded,
        start: Duration,
        paused: bool,
    ) -> Option<u64> {
        if !self.play_is_current(request) {
            return None;
        }
        self.analyzer.reset(loaded.sample_rate);
        self.sink.stop();
        self.entries.clear();
        // Held while seeking, so the beginning of the file is not heard first.
        if paused || !start.is_zero() {
            self.sink.pause();
        }
        let id = self.push(loaded);
        if !start.is_zero() {
            // A file that cannot seek plays from its beginning.
            let _ = self.sink.try_seek(start);
        }
        if !paused {
            self.sink.play();
        }
        Some(id)
    }

    /// Registers a request to change what follows the source `after`. `None`
    /// when a newer one already arrived.
    pub fn begin_next(&mut self, request: u64) -> Option<Loader> {
        if request < self.latest_next {
            return None;
        }
        self.latest_next = request;
        Some(self.loader())
    }

    /// Makes `next` (or nothing) follow the source `after`, *without* stopping
    /// it, so it begins the instant `after` ends (gapless playback). Anything
    /// queued there before is taken back.
    ///
    /// Returns `None`, changing nothing, when the request was superseded or
    /// `after` is no longer what is playing.
    pub fn finish_next(&mut self, request: u64, after: u64, next: Option<Loaded>) -> Option<u64> {
        if request != self.latest_next || self.audible().map(|e| e.id) != Some(after) {
            return None;
        }
        // Finished sources are not needed any more; without this the list
        // would grow for as long as music plays.
        let done = audible_index(self.entries.len(), self.sink.len());
        self.entries.drain(..done);
        for e in self.entries.iter().filter(|e| e.id != after) {
            e.cancelled.store(true, Ordering::Release);
        }
        next.map(|loaded| self.push(loaded))
    }

    pub fn pause(&self) {
        self.sink.pause();
    }

    pub fn resume(&self) {
        self.sink.play();
    }

    /// Stops playback, and any track that is still loading.
    pub fn stop(&mut self, request: u64) {
        self.latest_play = self.latest_play.max(request);
        self.sink.stop();
        self.entries.clear();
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
        let paused = self.sink.is_paused();
        let volume = self.sink.volume();
        match self.audible() {
            Some(entry) if !self.sink.empty() => PlayerState {
                path: Some(entry.path.clone()),
                position_secs: self.sink.get_pos().as_secs_f64(),
                duration_secs: entry.duration.map(|d| d.as_secs_f64()).unwrap_or(0.0),
                paused,
                playing: !paused,
                volume,
                source_id: Some(entry.id),
            },
            _ => PlayerState {
                path: None,
                position_secs: 0.0,
                duration_secs: 0.0,
                paused,
                playing: false,
                volume,
                source_id: None,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metadata::ReplayGainInfo;
    use rodio::buffer::SamplesBuffer;

    fn collect<S: Source<Item = i16>>(s: S) -> Vec<i16> {
        s.collect()
    }

    #[test]
    fn gain_source_scales_and_clamps() {
        let src = SamplesBuffer::new(1, 44_100, vec![1000i16, -1000, 30_000, -30_000]);
        assert_eq!(
            collect(GainSource::new(src, 2.0)),
            vec![2000, -2000, 32_767, -32_768]
        );
        let src = SamplesBuffer::new(1, 44_100, vec![1i16, 2, 3]);
        assert_eq!(collect(GainSource::new(src, 1.0)), vec![1, 2, 3]);
        let src = SamplesBuffer::new(1, 44_100, vec![3i16, -3]);
        assert_eq!(collect(GainSource::new(src, 0.5)), vec![2, -2]); // rounds half away from zero
    }

    #[test]
    fn gain_source_forwards_format() {
        let src = SamplesBuffer::new(2, 48_000, vec![0i16; 96_000]);
        let g = GainSource::new(src, 0.5);
        assert_eq!(g.channels(), 2);
        assert_eq!(g.sample_rate(), 48_000);
        assert_eq!(g.total_duration(), Some(Duration::from_secs(1)));
    }

    #[test]
    fn replay_gain_mode_round_trips() {
        for m in [
            ReplayGainMode::Off,
            ReplayGainMode::Track,
            ReplayGainMode::Album,
        ] {
            assert_eq!(ReplayGainMode::parse(m.as_str()), Some(m));
        }
        assert_eq!(ReplayGainMode::parse("loud"), None);
    }

    #[test]
    fn replay_gain_factor_math() {
        let tags = ReplayGainInfo {
            track_gain_db: Some(-6.0),
            album_gain_db: Some(-20.0),
        };
        let close = |a: f32, b: f32| (a - b).abs() < 1e-4;
        assert_eq!(replay_gain_factor(ReplayGainMode::Off, tags, 6.0), 1.0);
        assert!(close(
            replay_gain_factor(ReplayGainMode::Track, tags, 0.0),
            0.501_187
        ));
        assert!(close(
            replay_gain_factor(ReplayGainMode::Album, tags, 0.0),
            0.1
        ));
        // Pre-amp adds to the tag gain.
        assert!(close(
            replay_gain_factor(ReplayGainMode::Track, tags, 6.0),
            1.0
        ));
        // Missing tag → unity, pre-amp ignored.
        let none = ReplayGainInfo::default();
        assert_eq!(replay_gain_factor(ReplayGainMode::Track, none, 10.0), 1.0);
        // Clamped to ±60 dB.
        let huge = ReplayGainInfo {
            track_gain_db: Some(500.0),
            album_gain_db: None,
        };
        assert!(close(
            replay_gain_factor(ReplayGainMode::Track, huge, 0.0),
            1000.0
        ));
    }

    #[test]
    fn audible_index_tracks_gapless_advance() {
        // Three sources appended; none finished yet.
        assert_eq!(audible_index(3, 3), 0);
        // First finished → second is audible.
        assert_eq!(audible_index(3, 2), 1);
        assert_eq!(audible_index(3, 1), 2);
        // Never underflows.
        assert_eq!(audible_index(0, 2), 0);
    }

    /// A player without a sound card, and the samples it would send to one.
    fn silent_player() -> (Player, rodio::queue::SourcesQueueOutput<f32>) {
        let (sink, out) = Sink::new_idle();
        (Player::with_sink(sink, None), out)
    }

    /// A mono 8 kHz WAV in which every sample has the value `level`.
    fn wav(dir: &crate::paths::test_util::TempDir, name: &str, level: i16, len: usize) -> String {
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(36 + len as u32 * 2).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&8000u32.to_le_bytes());
        b.extend_from_slice(&16000u32.to_le_bytes());
        b.extend_from_slice(&2u16.to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(len as u32 * 2).to_le_bytes());
        for _ in 0..len {
            b.extend_from_slice(&level.to_le_bytes());
        }
        let path = dir.path().join(name);
        std::fs::write(&path, b).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn start(p: &mut Player, request: u64, path: &str) -> u64 {
        let loaded = p.begin_play(request).unwrap().load(path).unwrap();
        p.finish_play(request, loaded, Duration::ZERO, false)
            .unwrap()
    }

    fn follow(p: &mut Player, request: u64, after: u64, path: &str) -> Option<u64> {
        let loaded = p.begin_next(request)?.load(path).unwrap();
        p.finish_next(request, after, Some(loaded))
    }

    /// The distinct non-silent levels heard, in order.
    fn levels(out: &mut rodio::queue::SourcesQueueOutput<f32>, samples: usize) -> Vec<i32> {
        let mut heard = Vec::new();
        for s in out.by_ref().take(samples) {
            let level = (s * 32768.0).round() as i32;
            if level != 0 && heard.last() != Some(&level) {
                heard.push(level);
            }
        }
        heard
    }

    #[test]
    fn replacing_the_next_track_takes_back_the_old_one() {
        let dir = crate::paths::test_util::TempDir::new("next");
        let a = wav(&dir, "a.wav", 1000, 4000);
        let b = wav(&dir, "b.wav", 2000, 4000);
        let c = wav(&dir, "c.wav", 3000, 4000);
        let (mut p, mut out) = silent_player();

        let first = start(&mut p, 1, &a);
        assert_eq!(levels(&mut out, 1000), vec![1000]);
        follow(&mut p, 2, first, &b).unwrap();
        let next = follow(&mut p, 3, first, &c).unwrap();
        assert_eq!(p.state().source_id, Some(first));

        // `b` is never heard, and `c` follows without a gap.
        let rest: Vec<f32> = out.by_ref().take(6900).collect();
        assert!(rest.iter().all(|s| s.abs() > 0.01), "there was a gap");
        assert!(!rest.iter().any(|s| (s * 32768.0).round() as i32 == 2000));
        assert_eq!(p.state().source_id, Some(next));
        assert_eq!(p.state().path.as_deref(), Some(c.as_str()));

        // Finished entries are dropped the next time something is queued.
        follow(&mut p, 4, next, &a).unwrap();
        assert_eq!(p.entries.len(), 2);

        // Nothing after this one: it plays out and playback ends.
        assert_eq!(
            p.begin_next(5).map(|_| p.finish_next(5, next, None)),
            Some(None)
        );
        assert_eq!(levels(&mut out, 9000), vec![3000]);
        assert_eq!(p.state().source_id, None);
    }

    #[test]
    fn the_newest_request_wins() {
        let dir = crate::paths::test_util::TempDir::new("order");
        let a = wav(&dir, "a.wav", 1000, 4000);
        let b = wav(&dir, "b.wav", 2000, 4000);
        let (mut p, _out) = silent_player();

        let slow = p.begin_play(1).unwrap();
        let fast = p.begin_play(2).unwrap();
        let id = p.finish_play(2, fast.load(&b).unwrap(), Duration::ZERO, false);
        assert!(id.is_some());
        let late = p.finish_play(1, slow.load(&a).unwrap(), Duration::ZERO, false);
        assert_eq!(late, None);
        assert!(p.begin_play(1).is_none());
        assert_eq!(p.state().path.as_deref(), Some(b.as_str()));

        // A track for a source that is no longer playing is not queued.
        assert_eq!(follow(&mut p, 3, 999, &a), None);
        assert_eq!(p.entries.len(), 1);
    }

    #[test]
    fn stopping_cancels_a_track_that_is_still_loading() {
        let dir = crate::paths::test_util::TempDir::new("stop");
        let a = wav(&dir, "a.wav", 1000, 4000);
        let (mut p, _out) = silent_player();
        let loader = p.begin_play(1).unwrap();
        p.stop(2);
        let loaded = loader.load(&a).unwrap();
        assert_eq!(p.finish_play(1, loaded, Duration::ZERO, false), None);
        assert_eq!(p.state().path, None);
    }

    #[test]
    fn starts_paused_at_a_position() {
        let dir = crate::paths::test_util::TempDir::new("resume");
        let a = wav(&dir, "a.wav", 1000, 16_000);
        let (mut p, mut out) = silent_player();
        // Seeking waits for the audio thread, so something has to pull samples.
        let done = Arc::new(AtomicBool::new(false));
        let stop = done.clone();
        let audio = std::thread::spawn(move || {
            while !stop.load(Ordering::Acquire) {
                out.by_ref().take(100).for_each(drop);
                std::thread::sleep(Duration::from_millis(1));
            }
            out
        });
        let loaded = p.begin_play(1).unwrap().load(&a).unwrap();
        p.finish_play(1, loaded, Duration::from_millis(1500), true)
            .unwrap();
        std::thread::sleep(Duration::from_millis(50));
        let s = p.state();
        done.store(true, Ordering::Release);
        audio.join().unwrap();
        assert!(s.paused && !s.playing);
        assert!((s.position_secs - 1.5).abs() < 0.05, "{}", s.position_secs);
    }
}
