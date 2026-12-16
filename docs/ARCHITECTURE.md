# Neutrino architecture

Neutrino is a Tauri 2 app: one webview running a React 19 UI, and a Rust
process that does all audio, file, and OS work. The two talk only through
Tauri IPC: typed `invoke` wrappers in `src/tauri.ts`, and two events.

```
React UI (src/)                         Rust (src-tauri/src/)
──────────────                          ─────────────────────
components/  ── props ──┐               commands.rs   IPC surface, validation
hooks/       ── state ──┤  invoke ───▶  ├─ paths.rs   path checks
lib/ (pure)             │  ◀── events   ├─ error.rs   AppError { kind, message }
tauri.ts     ───────────┘               ├─ audio.rs   Player (rodio Sink + queue)
                                        ├─ decoder.rs symphonia / opus / wv / ape
                                        ├─ spectrum.rs FFT tap for the visualizer
                                        ├─ eq.rs      10-band biquad EQ
                                        ├─ metadata.rs lofty tags, art, scan
                                        ├─ store.rs   SQLite key-value store
                                        ├─ playlist.rs playlists in the store
                                        └─ media.rs   MPRIS / SMTC / Now Playing
```

## Frontend

- **`App.tsx`** is only the composition root: it wires hooks to components.
- **Hooks** own state and side effects:
  - `usePlayback` handles the play queue, transport actions, the 500 ms
    `get_state` poll, and gapless preroll.
  - `useLibrary` handles folders, scanning, search, and externally opened
    files.
  - `usePlaylists` lists playlists and adds or removes tracks.
  - `usePersistedSettings` loads and saves the settings blob, and applies
    EQ and ReplayGain.
  - `useTheme`, `useGlobalShortcuts`, `useOpenedFiles`, and `useTauriEvent`
    cover OS and window integration.
  - `usePanes` decides which halves of the right panel (Now playing, track
    details) are shown, from the saved toggles and the window size.
- **Components** (`components/`) are presentational. The only local state
  they keep is UI-only (selection, popover open, frame view).
- **`lib/`** holds pure, unit-tested logic: queue ordering
  (`prerollIndex` / `nextIndex` / `prevIndex`), track sorting, merging, and
  filtering, settings validation, and error formatting.
- **Errors.** Every failure goes to `reportError(context, err)`, which logs
  it and shows a toast (`components/Toasts.tsx`). `ErrorBoundary` catches
  render crashes.

## IPC contract

- Commands return `Result<T, AppError>`. Errors serialize as
  `{ "kind": "notFound" | "invalidInput" | "io" | "decode" | "metadata" |
  "store" | "internal", "message": "…" }`.
- Every path argument is validated by `paths.rs`. It must be absolute and
  canonicalize to an existing file. Audio files must have a supported
  extension, and so must the target of a symlink. The path **as given** is
  used afterwards, because it is the track's identity in the UI.
- Tags are written to a temporary copy that is checked and then renamed over
  the original (`safe_write.rs`), so a failed save or a playing track is safe.
- Commands that touch the filesystem are `async` and run on the blocking
  pool. Player commands are synchronous and serialize on `Mutex<Player>`.
- Events: `open-file` (`string[]`, from the single-instance plugin or a
  macOS open event) and `media-control` (`{ action, … }`, from the OS media
  widget).
- Capabilities (`capabilities/default.json`): `core:default`,
  `core:window:allow-set-focus`, `dialog:allow-open`, `updater:default`, and
  `process:allow-restart`. Nothing else.

## Audio pipeline

```
file ─▶ Decoder ─▶ TapSource ─▶ EqualizerSource ─▶ GainSource ─▶ rodio Sink ─▶ cpal
         │           │ mono downmix → Analyzer     │ 10 RBJ peaking     │ ReplayGain
         │           │ (FFT 2048, hop 1024)        │ biquads/channel    │ + pre-amp,
         │           ▼                             │ (shared gains,     │ clamped i16
         │        get_spectrum (≈30 Hz poll)       │  live-updatable)   │
         ├─ Symphonia: streaming, seekable (MP3, FLAC, Vorbis, AAC/ALAC, WAV, AIFF, CAF, MKV)
         └─ Pcm: whole-file decode to SamplesBuffer (Opus, WavPack, APE)
```

- **Decoder** (`decoder.rs`) dispatches on the file extension. The
  Symphonia path opens a `std::fs::File` directly, so MP4 seeking works (it
  works around a rodio 0.19 `byte_len` bug), and it only feeds packets from
  the selected track to the codec. A read error or end of stream ends the
  source cleanly.
- **Gapless playback.** `play` stops the sink and appends one source.
  `enqueue_next` appends another without stopping. `Player` records each
  appended path, and the audible one is `queue[queue.len() - sink.len()]`
  (`audible_index`). The frontend's poll sees the path change and updates the
  UI. When `queueDepth < 1` it prerolls the next track, choosing it with
  `prerollIndex` for the current mode.
- **EQ.** Coefficients are rebuilt lazily on the audio thread when the
  shared gains change. Bands at or above 0.45·fs are bypassed.
- **ReplayGain** is read from tags when a source is built
  (`replay_gain_factor`). It applies to the next track loaded, not the one
  playing.
- **Spectrum.** Ring buffers and a precomputed Hann window keep the
  per-sample cost O(1). The FFT runs every 1 024 samples.

## Persistence

`store.rs` holds a single SQLite table, `kv(collection, key, value)`, in the
app data folder. All statements are parameterized, and the webview never
runs SQL.

- `neutrino/library` holds the settings blob (folders, mode, volume, theme,
  accent, seek step, EQ, ReplayGain).
- `playlists/<id>` holds `{ name, paths[] }`. Paths are resolved to tracks
  when a playlist is read, and missing files are hidden but kept in storage.

The track list itself is not persisted. Every folder is rescanned at
startup (see ROADMAP R3).

## Updates

`tauri-plugin-updater` reads
`https://github.com/VanguardArts/neutrino/releases/latest/download/latest.json`.
`release.yml` publishes that file, using tauri-action's
`includeUpdaterJson`, alongside signed artifacts from
`bundle.createUpdaterArtifacts`. `useUpdater` checks 5 s after launch and
every 6 h. Background failures, such as being offline, are only logged.
When a newer version exists, `UpdateButton` appears in the header. It
downloads with progress, verifies the minisign signature against
`plugins.updater.pubkey`, installs the update, and relaunches
(`plugin-process`).

How each platform installs:
- Windows runs the NSIS or MSI installer in passive mode.
- macOS replaces the `.app`.
- The AppImage replaces itself.
- `.deb` and `.rpm` installs run `dpkg -i` / `rpm -U` through `pkexec` (with
  a graphical sudo prompt as a fallback). The bundle type is embedded in the
  binary at bundle time, so each install fetches its own format.

## OS integration

- **Single instance.** A second launch forwards its audio-file arguments,
  made absolute against that launch's working directory, through
  `open-file`.
- **Media controls** (`media.rs`, `playwire`). OS events become
  `media-control` events. A publisher thread pushes title, artist, album,
  artwork (extracted to `<data>/artwork/`), position, and the shuffle/repeat
  state every 500 ms.
