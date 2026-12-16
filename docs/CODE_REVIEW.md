# Neutrino — Code Review

*Reviewed revision:* `f8dfa06` (v0.3.1, `main`), December 2026.
*Scope:* the whole repository: `src/` (React/TypeScript), `src-tauri/src/` (Rust),
`src-tauri/capabilities/`, `tauri.conf.json`, and the CI and release workflows.

This document describes the code **as it was before the hardening branch**.
Items fixed on that branch are marked **[fixed]**. Everything else is tracked
in [`ROADMAP.md`](ROADMAP.md).

---

## 1. Architecture overview

```
┌────────────────────────── WebView (React 19) ───────────────────────────┐
│ App.tsx (1 627 lines): all state, effects, and views                    │
│  ├─ Visualizer.tsx   canvas renderer, polls get_spectrum every 33 ms    │
│  ├─ Equalizer.tsx    modal, edits [gains, enabled]                      │
│  └─ MetadataEditor   modal, track_metadata / write_track_metadata       │
│ tauri.ts: typed invoke() wrappers (one per command)                     │
└──────────────┬───────────────────────────────▲──────────────────────────┘
               │ invoke (JSON)                  │ events: open-file, media-control
┌──────────────▼───────────────────────────────┴──────────────────────────┐
│ commands.rs: 28 #[tauri::command]s, all Result<_, String>               │
│  ├─ audio.rs     Player { rodio Sink, queue, Analyzer, EqState, RG }    │
│  │    source chain: Decoder → TapSource → EqualizerSource → GainSource  │
│  ├─ decoder.rs   Symphonia (streaming) | Opus/WavPack/APE (whole-file   │
│  │               decode into a SamplesBuffer)                           │
│  ├─ spectrum.rs  mono tap → 2048-pt Hann FFT every 1024 samples         │
│  ├─ eq.rs        10 RBJ peaking biquads per channel                     │
│  ├─ metadata.rs  lofty tags/art, recursive folder scan, tag writing     │
│  ├─ store.rs     SQLite kv(collection, key, value) (lazy connection)    │
│  ├─ playlist.rs  playlists as JSON blobs in the kv store                │
│  └─ media.rs     playwire (MPRIS/SMTC/Now Playing); 500 ms publisher    │
└─────────────────────────────────────────────────────────────────────────┘
```

**IPC boundary.** The webview never touches the filesystem through plugins.
Every file operation goes through a custom command that takes a path string.
Custom commands are *not* restricted by Tauri capabilities, so the commands
themselves are the security boundary (see §3).

**Audio pipeline.** `play(path)` builds the full source chain, stops the sink,
and appends the new source. Gapless playback works because the frontend calls
`enqueue_next` while a track is playing. The backend keeps `queue: Vec<PathBuf>`
in append order and works out the audible track as
`queue.len() - sink.len()`. The frontend polls `get_state` every 500 ms. When
the audible path changes, it updates its index. When `queueDepth < 1`, it
prerolls the next track.

**Playback queue and order.** These live entirely in the frontend
(`queueRef`, `indexRef`, `modeRef`, `preroll`, `next`, `prev`). Shuffle is
random-with-no-immediate-repeat, not a shuffled permutation.

**Metadata.** `lofty` reads the primary tag (falling back to the first tag) for
both display and editing. A library scan is a synchronous recursive
`read_dir` plus one `lofty::read_from_path` per file.

**Library store.** There is no library database. Only the *settings blob*
(`neutrino/library`: folders, mode, volume, theme, EQ, and ReplayGain) is
persisted. Every launch rescans every folder.

**Equalizer.** Gains sit in `Arc<Mutex<[f32;10]>>`. Coefficients are rebuilt
lazily on the audio thread when the cached gains differ.

**Visualizer.** The tap runs *before* the EQ. Frames are pulled over IPC at
about 30 Hz and drawn on two canvases with `requestAnimationFrame`. React does
not re-render per frame (all state is in refs), which is good.

**Media keys.** A `playwire` callback emits `media-control` events to the
webview. A background thread publishes `PlaybackState` every 500 ms. It reads
the player state, the playback mode, and the tags/art cached per track.

---

## 2. Bugs, correctness risks, and robustness issues

### Critical

| # | Where | Finding |
|---|-------|---------|
| C1 **[fixed]** | `lib.rs` setup; `media.rs:181`; `commands.rs:175` | **`Mutex<PlaybackMode>` is never registered with `app.manage`.** `app.state::<Mutex<PlaybackMode>>()` panics when the state is missing, so the media publisher thread dies on its first tick (500 ms after launch). The OS media widget then never receives title, artist, position, or artwork. `set_mode` also returns a "state not managed" error on every call, which the frontend swallows with `.catch(() => {})`. Media keys still work, because they arrive through the event callback, and that hides the bug. |
| C2 **[fixed]** | `metadata.rs` `collect_audio_files` | **Symlink loops cause unbounded scans.** `path.is_dir()` follows symlinks and no visited set is kept. A symlink to an ancestor (common in music folders, e.g. `Various -> ..`) makes the scan loop forever while the stack and output vector grow. The command runs on the main thread (see H1), so the whole app hangs. |

### High

| # | Where | Finding |
|---|-------|---------|
| H1 **[partly fixed]** | `commands.rs` (all commands) | **Every command is synchronous, so every command runs on the main thread** (Tauri 2 runs non-`async` commands on the main thread). `scan_folder` on a large library, `play` / `enqueue_next` on Opus/WavPack/APE (which decode the **whole file** before returning), `playlist_get` (one tag read per entry), and `track_artwork` all freeze the window and the OS event loop while they run. *Fixed:* the I/O-only commands (`scan_folder`, `read_track`, `track_artwork`, `track_metadata`, `write_track_metadata`, `playlist_get`) now run on the async runtime's blocking pool. *Deferred:* `play` / `enqueue_next` still decode under the player lock. Making them non-blocking needs the decode moved out of the lock plus a cancellation design (ROADMAP R1). |
| H2 | `decoder.rs` `decode_opus`, `decode_wavpack`, `decode_ape` | **Whole-file in-memory decode.** One hour of 48 kHz stereo audio is about 690 MB of `i16`. `decode_wavpack` also keeps the full compressed file in memory. A long DJ mix or an audiobook in `.opus` can exhaust memory, and the preroll doubles peak memory during the transition. Needs streaming adapters (ROADMAP R2). |
| H3 **[fixed]** | `playlist.rs` `get`; `App.tsx` `appendToPlaylist` | **Silent playlist data loss.** `playlist_get` drops entries whose files do not exist. `appendToPlaylist` then rebuilds the stored path list *from the filtered tracks* and writes it back. If a playlist points at an unmounted external drive or network share, adding one track permanently deletes every entry on that drive. *Fixed:* a backend `playlist_add_tracks` appends to the *stored* paths. |
| H4 **[fixed]** | `App.tsx` track-list render | **O(n²) render on every poll tick.** Each row calls `displayed.findIndex(...)`. The 500 ms `getState` poll calls `setPlayer(s)` with a fresh object every time, even when nothing changed, so the 1 627-line component re-renders the whole track list twice a second. With 10 000 tracks that is about 10⁸ comparisons per render. *Fixed:* the row index comes from `map`, and the poll keeps the previous object when nothing changed. Virtualizing the list is still a roadmap item. |
| H5 **[fixed]** | `eq.rs` `peaking` | **Unstable filter when a band is at or above Nyquist.** `(f0/fs).clamp(0, 0.5)` maps the 16 kHz band to exactly π for any `fs ≤ 32 kHz` (common for 22.05, 24, and 16 kHz Opus/WAV and speech files). At ω₀ = π, α = sin(π)/2Q ≈ 0, which puts the poles on the unit circle: a marginally stable filter that rings or grows with float error. *Fixed:* bands at or above 0.45·fs become identity filters. |
| H6 **[fixed]** | `spectrum.rs` `Analyzer::push` | **O(512) work per sample on the audio thread.** `wave_hist.remove(0)` shifts 511 floats for *every* mono sample (about 22 M float moves per second at 44.1 kHz). The Hann window is also recomputed with 2 048 `cos()` calls on every hop. All of this happens inside the analyzer mutex that `get_spectrum` also takes. *Fixed:* a ring buffer and a precomputed window give identical output. |

### Medium

| # | Where | Finding |
|---|-------|---------|
| M1 **[fixed]** | `decoder.rs` `skip_back_a_tiny_bit` | The borrow uses `frac = 1.0 - frac` where `frac` is already negative, so it produces `1.0001` (an invalid fraction above 1). It should be `1.0 + frac`. This is hit when seeking within 1 ms of the end of a track whose frac is under 0.0001. |
| M2 **[fixed]** | `decoder.rs` `SymphoniaDecoder::next` / `refine_position` | Packets are not filtered by `track_id` after the first frame. In a multi-track container (MKV, or MP4 with a chapter or cover track) packets from other tracks are fed to the audio codec, which gives decode errors or garbage. `refine_position` also subtracts `required_ts - actual_ts` without `saturating_sub`. |
| M3 **[fixed]** | `App.tsx` folder-scan effect | Removing the **last** library folder never clears its tracks (the effect returns early when `folders.length === 0`). They stay listed and playable until the next restart. |
| M4 **[fixed]** | `App.tsx` settings load | If the saved settings blob fails to parse, it is replaced by defaults on the next state change. The user loses their folder list without being told. *Fixed:* a parse failure now shows an error and **does not** enable persistence for that session. |
| M5 **[fixed]** | `media.rs` | `file://{path}` URLs are built by string formatting: there is no percent-encoding, and Windows paths come out as `file://C:\…`. MPRIS `xesam:url` / `mpris:artUrl` are invalid for any path with spaces, `#`, `%`, or non-ASCII characters, so artwork fails to show in GNOME/KDE widgets for those tracks. *Fixed:* paths now go through `Url::from_file_path`. |
| M6 | `audio.rs` `Player::play` | `Sink::stop()` followed by `append()` blocks in `sleep_until_end()` until the old sources drain, while the player mutex is held. The delay is small (5 ms ticks) but it sits on the main thread. |
| M7 | `audio.rs` `enqueue_next`; `spectrum.rs` | The analyzer is only `reset(sample_rate)` on `play`. A gapless transition to a track at a different sample rate keeps the old band edges, so the visualizer is mis-scaled for the whole track. |
| M8 | `App.tsx` `preroll` / poll loop | A narrow race can enqueue the same next track twice. A `getState` started before an in-flight `enqueue_next` finishes reports `queueDepth 0` after `prerollBusyRef` has been cleared, which triggers a second preroll. Separately, changing the mode (e.g. to repeat-one) after a track is prerolled does not re-plan the queued track. |
| M9 **[fixed]** | `metadata.rs` `write_metadata` | Tags are written in place, not atomically. A crash or power loss mid-write can corrupt the file. Writing tags to the track that is currently playing also races with the streaming decoder. *Fixed:* tags are written to a checked temporary copy that is swapped in atomically (`safe_write.rs`). |
| M10 | `eq.rs` | There is no pre-amp or headroom. Boosting +12 dB hard-clips at `i16` limits. Applying ReplayGain *after* the EQ does not help with that clipping. The tap sits before the EQ, so the visualizer does not reflect it. |
| M11 | `eq.rs` `EqualizerSource::next` | The gains mutex is locked on **every sample** on the audio thread. In practice it is uncontended, but a lock on a real-time thread is a latent glitch source. A generation counter in an atomic would avoid it. (Not changed: the brief excludes EQ rewrites.) |
| M12 | `audio.rs` | `queue` / `queue_durations` grow without bound during a long gapless session (one entry per track). This is tiny per entry but never trimmed. |

### Low

| # | Where | Finding |
|---|-------|---------|
| L1 **[fixed]** | `capabilities/default.json` | `core:window:allow-set-focus` is not granted, so the OS "Raise" action (`getCurrentWindow().setFocus()`) is denied and the error is swallowed. |
| L2 | `decoder.rs` `decode_wavpack` | Integer WavPack below 16 bits is not scaled up (8-bit files play about 48 dB too quiet). `wavpack_audio` searches the *entire* stream for `APETAGEX`, so a byte-level match inside audio data would truncate the file (extremely unlikely). |
| L3 | `metadata.rs` | Paths are passed around as `to_string_lossy()` strings. On Linux, a non-UTF-8 filename round-trips to a different path and fails to play. |
| L4 | `media.rs` | The artwork cache (`<data>/artwork/*.jpg`) is never pruned, and a cached file is reused even after the track's art is edited. |
| L5 | `commands.rs` | `seek(f64::INFINITY)` would panic in `Duration::from_secs_f64`. JSON cannot encode ±∞ or NaN, so this cannot be reached over IPC today, but the guard is cheap. **[fixed]** (non-finite seek, volume, gain, and pre-amp values are now rejected). |
| L6 | `App.tsx` `prev` | "Previous" from the first track wraps to the last track even when repeat is off. It never restarts the current track. This is a product decision; not changed. |
| L7 | `App.tsx` | The seek-bar maximum and the displayed duration come from lofty (`currentTrack.durationSecs`), while `seekBy` uses the decoder's `player.durationSecs`. The two can disagree for VBR MP3 files without a Xing header. |
| L8 | `store.rs` | Each method repeats the lazy-open boilerplate and uses `unwrap()` after the `is_none` check. There is no `PRAGMA journal_mode=WAL` / `busy_timeout`. **[fixed]** (refactored into one `with_conn` helper; no behaviour change). |

---

## 3. Security

1. **Capabilities were broader than needed [fixed].** The default capability
   granted `fs:default`, `opener:default` (open arbitrary http/https/mailto
   URLs and reveal paths), `os:default`, and all of `dialog:default`. The
   frontend uses none of the fs, opener, or os APIs, and from the dialog plugin
   it uses only `open()`. The capability now grants exactly `core:default`,
   `core:window:allow-set-focus`, and `dialog:allow-open`. The three unused
   plugins are still initialized in Rust. Removing the crates and npm packages
   is a roadmap item.
2. **Custom commands accept arbitrary paths [hardened].** `track_metadata`,
   `track_artwork`, `read_track`, `play`, and especially `write_track_metadata`
   accepted any path string. A script injected into the webview could rewrite
   tags on any file lofty can parse. The CSP (`script-src 'self'`, no remote
   origins) and React's escaping make injection unlikely, and tag values are
   rendered as text. Even so, the commands are the real boundary. *Fixed:* every
   path-taking command now goes through `paths::resolve_audio_file`, which
   requires an absolute path that canonicalizes to an existing regular file
   with a supported audio extension. `scan_folder` requires an existing
   directory.
3. **SQLite.** All statements are parameterized (`?1, ?2, …`). No SQL is
   built from strings, and the webview cannot run SQL. Values are opaque JSON.
   There is no size limit on `store_set` values (acceptable locally).
4. **File-dialog handling.** The returned paths are trusted as-is. The
   hardening above covers them as well.
5. **Files that disappear mid-read [hardened].** Commands now fail with a clear
   "file not found / no longer exists" error instead of a generic lofty or
   symphonia message. A file deleted *during* a streaming decode ends the track
   early (`next()` returns `None`). That is safe but silent. Surfacing it needs
   an error channel from the audio thread (roadmap).
6. **`unsafe impl Send/Sync for OwnedStream`** (`audio.rs`). The safety comment
   claims the stream is "only accessed from the audio thread". In fact it is
   created on the main thread and stored in managed state, so it is merely
   *never touched* after creation. That is sound in practice on all three
   platforms (cpal's `!Send` marker is conservative), but the comment should
   say exactly that **[fixed]**.
7. **CSP.** `dangerousDisableAssetCspModification: ["style-src"]` combined with
   `'unsafe-inline'` styles is acceptable (needed for Tailwind and the inline
   `--fill` style).
8. **Supply chain.** No `cargo audit` or `npm audit` runs in CI (roadmap).

---

## 4. Frontend quality

* **`App.tsx` is a 1 627-line god component [fixed].** It holds about 40
  `useState`s, 20 refs, and every view. *Fixed:* it is now split into feature
  components (`Header` + `SettingsMenu`, `Sidebar`, `TrackList`,
  `PlaylistHeader`, `NowPlaying`, `Transport`) and hooks (`usePlayback`,
  `useLibrary`, `usePlaylists`, `usePersistedSettings`, `useTheme`,
  `useGlobalShortcuts`, `useOpenedFiles`, `useTauriEvent`). The pure helpers
  live in `src/lib/`. Behaviour is identical.
* **State management.** Plain React state plus refs mirrored by effects. The
  ref-mirroring pattern (`xRef.current = x` in an effect) means callbacks read
  values one commit late, which is the cause of M8. A reducer or a small store
  (Zustand or `useSyncExternalStore`) for the playback state would remove most
  of the refs (roadmap).
* **Error handling [fixed].** Roughly 25 `.catch(() => {})` calls silently
  dropped failures (`setEq`, `setVolume`, `seek`, `pause`, `resume`,
  `storeSet`, `setMode`, `enqueueNext`…), and the only error UI was one sticky
  string with no auto-dismiss. There was no error boundary, so a render
  exception blanked the window. *Fixed:* an `ErrorBoundary` with a recovery
  screen, a toast queue (`ToastProvider` / `useToast`) with auto-dismiss and
  de-duplication, and every user-facing silent catch routed through
  `reportError(context, err)`. Deliberate exceptions: the 500 ms poll
  reports only after 10 consecutive failures; artwork and version lookups
  log a console warning (cosmetic); and the visualizer's 30 Hz spectrum poll
  stays silent.
* **Structured Rust errors [fixed].** Commands returned `Result<_, String>`.
  They now return `Result<_, AppError>`, which serializes as
  `{ kind, message }` (`kind` ∈ `notFound | invalidInput | io | decode |
  metadata | store | internal`). The frontend's `errorMessage()` handles both
  the new shape and plain strings.
* **Accessibility.**
  - Track rows can only be *played* by double-click, so there is no keyboard
    path to start a track. **[fixed]**: Enter on a focused row plays it,
    matching double-click.
  - Folder and playlist entries are clickable `<div>`s with no role or
    tabindex, and their remove/delete buttons are `opacity-0` even when
    focused. **[fixed]**: they are now buttons, and the remove buttons get
    `focus-visible:opacity-100`.
  - The modals (EQ, tag editor) have no `role="dialog"`, `aria-modal`,
    labelled title, or focus trap or restore. **[partly fixed]**: role,
    aria-modal, and labelling are added; the focus trap is deferred.
  - The settings popover declares `aria-haspopup="menu"` without
    `role="menu"`, and the theme and mode toggles lack `aria-pressed`.
    **[fixed]** (now `aria-haspopup="dialog"`, and `aria-pressed` is set).
  - The global Space shortcut still fires while a modal is open.
* **Re-render and perf risks.** See H4. The visualizer loop itself is well
  built (refs plus rAF, idle stop). The only per-frame cost is the 30 Hz
  `get_spectrum` IPC, which runs on the main thread (H1) and can overlap if a
  call takes longer than 33 ms (an in-flight guard is now added **[fixed]**).
  The track list is not virtualized (roadmap).
* **i18n.** All strings are hard-coded English (roadmap).

---

## 5. Missing "flagship engineering" pieces

| Piece | Before | Now |
|-------|--------|-----|
| Rust unit tests | none | decoder helpers, APE PCM conversion, ReplayGain parsing, tag pair parsing, MIME sniffing, EQ coefficients (DC gain, Nyquist guard, identity), spectrum windowing, band edges and ring buffer, gain-source clamping, path resolution, playlists and store (in-memory/tempdir), media URL encoding |
| Frontend tests | none | Vitest (36 tests): `format`, `tracks`, `queue` (next/prev/preroll/mode), `keyboard`, `settings` (restore/validate), `player` (poll de-dup), `errors` |
| CI lint and format | `cargo check` + `npm run build` only | `cargo fmt --check`, `cargo clippy --all-targets -D warnings`, `cargo test`, ESLint, Prettier `--check`, Vitest |
| CHANGELOG | none | `CHANGELOG.md` (0.1.0 → 0.3.1, from git history) |
| CONTRIBUTING | none | `CONTRIBUTING.md` |
| Architecture docs | README table | `docs/ARCHITECTURE.md` |
| Error boundaries | none | `ErrorBoundary` + toasts |
| i18n | none | roadmap |
| Accessibility | partial | improved (above), roadmap for the rest |
| Dependency audit | none | roadmap |
