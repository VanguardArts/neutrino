# Changelog

All notable changes to Neutrino are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.0] — 2026-12-31

### Added
- **Sorting.** Click Title, Artist, Album, or Time above the track list to sort
  by it, and again to reverse. The choice is remembered.
- **Play queue.** Right-click tracks for "Play next" and "Add to queue". The
  queue button at the bottom right shows what is coming up.
- **Reorder playlists** by dragging tracks, or with Alt+Up/Down.
- **Pick up where you left off.** Neutrino reopens with the last track, position,
  and queue, paused.
- **Albums and Artists.** Browse the library as a grid of covers. Open an album
  to play it in order; drag or right-click a cover to queue it or add it to a
  playlist.
- **Large libraries open at once.** Neutrino remembers the tags it has read, and
  only reads new and changed files when it starts.
- **Lyrics**, as a third view next to Artwork and Visualizer. They come from the
  file's tags or an `.lrc` file next to it. Timed lyrics follow the song, and
  clicking a line jumps to it.
- **Sleep timer.** The moon button pauses playback after 15 to 90 minutes, or
  after the current track.
- **Edit tags of several tracks at once.** Select them, right-click, and pick
  "Edit tags…". Only the fields you tick are changed.
- **Playlist files.** Import and export playlists as M3U.
- The arrow keys move through the track list (hold Shift to select a range).

### Changed
- **Albums play in order.** The library is grouped by album artist and album,
  in disc and track order, instead of alphabetically by title.
- **Shuffle plays every track once** before repeating any, and Previous returns
  to the track you just heard.
- Tracks load in the background, so the window no longer freezes while a large
  file opens.
- Long lists only draw the rows in view.
- A track that cannot be read is skipped instead of stopping playback.

### Fixed
- Changing the shuffle or repeat mode now applies to the very next track.
- The highlighted section title in the sidebar shows the accent color again.

## [0.5.0] — 2026-12-16

### Added
- **Drag tracks to playlists.** Drag a track, or the whole selection, from
  the track list onto a playlist in the sidebar. Dropping on "New playlist"
  creates one with those tracks. Duplicates are skipped.
- **Right-click menus.** Right-click a track or selection (or press the Menu
  key) to play it, edit its tags, add it to a playlist, remove it from the
  open playlist, show it in the file manager, or copy its path. Right-click a
  playlist in the sidebar to rename or delete it.
- **Track details.** The right panel now has two parts: Now playing, and below
  it the selected track's artwork, tags, format, and path. Drag the divider to
  resize them, or hide either one with its × or the buttons in the header. In
  narrow windows, those buttons open the panel over the track list.

### Changed
- The visualizer no longer uses the CPU while Now playing is hidden.

### Fixed
- **Saving tags can no longer damage a file.** Tags are written to a
  temporary copy, which is checked and then swapped in. A crash or a full
  disk leaves the original as it was, and editing the track that is playing
  does not disturb playback.

## [0.4.1] — 2026-12-13

### Changed
- Maintenance release, delivered through the new in-app updater to confirm
  that 0.4.0 installs update themselves. No functional changes.

## [0.4.0] — 2026-12-13

### Added
- **In-app updates.** Neutrino checks GitHub for a newer signed release
  shortly after launch and every six hours. When one exists, an **Update**
  button appears in the header with the release notes and an "Install and
  restart" action. Settings → About has a **Check for updates** button.
  Updates are verified against Neutrino's signing key before they are
  installed. They are supported for Windows (NSIS/MSI), macOS, the Linux
  AppImage, and `.deb`/`.rpm` installs, which ask for your password through
  the system prompt.

### Fixed
- **OS Now Playing widget never received track info.** The playback-mode
  state was never registered, so the media publisher thread crashed shortly
  after launch and the shuffle/repeat sync failed on every change.
- The OS widget's "Raise" action was blocked by the capability file.
- Library scans no longer loop forever on folders containing a symlink to
  a parent directory.
- Adding tracks to a playlist no longer deletes the entries whose files are
  temporarily missing (for example, an unmounted external drive). The
  sidebar track count now updates after adding.
- Removing the last library folder now removes its tracks from the list.
- Unreadable saved settings are reported instead of being overwritten with
  defaults.
- Equalizer bands at or near the Nyquist frequency (the 16 kHz band on
  32 kHz and lower files) are bypassed instead of producing an unstable
  filter.
- Multi-track containers (MKV, MP4 with art or chapter tracks) no longer
  feed other tracks' packets to the audio decoder.
- Seeking to the very end of a track computed an invalid time.
- Now Playing track and artwork URLs are correctly percent-encoded
  (paths with spaces, `#`, or non-ASCII characters; Windows drive paths).
- Files passed on the command line with a relative path now resolve against
  the launching terminal's directory.

### Changed
- Commands return structured errors (`{ kind, message }`), and failures are
  shown as dismissible toasts instead of being silently ignored. A crash in
  the UI shows a recovery screen instead of a blank window.
- Library scans, tag reading and writing, artwork, and playlist loading run
  off the main thread, so the window stays responsive.
- Every path received from the UI is validated (absolute, existing, a
  supported audio file).
- Capabilities narrowed to least privilege: the webview no longer has
  access to the fs, opener, or os plugins.
- Lower CPU use: the visualizer's spectrum analysis no longer shifts a
  buffer on every audio sample, the track list no longer re-renders twice
  a second while idle, and row rendering is linear rather than quadratic.
- Keyboard and screen-reader improvements: Enter plays the focused track,
  folders and playlists are focusable, toggles expose their pressed state,
  and dialogs are labelled.

### Developer
- `App.tsx` split into feature hooks and components.
- Rust unit tests (57) and Vitest suites (36).
- CI gates on `cargo fmt`, `cargo clippy -D warnings`, `cargo test`, ESLint,
  Prettier, and Vitest.
- Added `CONTRIBUTING.md`, `docs/ARCHITECTURE.md`, `docs/CODE_REVIEW.md`,
  and `docs/ROADMAP.md`.

## [0.3.1] — 2026-12-01

### Fixed
- The playlist "Add files" and "Add folder" pickers, and navigating into
  library folders from the sidebar.

### Docs
- Update and uninstall instructions in the README.

## [0.3.0] — 2026-12-01

### Added
- Decoding for **Opus** (`opus-pure`), **WavPack** (`wavicle`), and
  **Monkey's Audio / APE** (`ape-decoder`, format version 3990+), all in pure
  Rust.

## [0.2.0] — 2026-12-01

### Added
- **Gapless playback**: the next track is prerolled into the audio sink.
- **OS media keys and Now Playing** via MPRIS (Linux), SMTC (Windows), and
  Now Playing (macOS), including album artwork.
- **10-band real-time equalizer** with presets.
- **ReplayGain** (track or album) with a pre-amp.
- **Playlists**: create, open, delete, and add tracks.
- **Tag viewer and editor** (via `lofty`, without re-encoding).
- **Live visualizer** (Halo, Oscilloscope, Spectrum) driven by a native FFT
  pipeline, plus album artwork in the Now Playing panel.
- Settings menu: theme (system/dark/light) and accent colour.
- Configurable seek step; Left/Right arrows seek.
- Space toggles play/pause; Ctrl/Cmd+Space stops.
- More formats (MP1/MP2, ALAC, AIFF, CAF, MKV) and cross-platform CI.

### Fixed
- Seeking while the equalizer is active.

## [0.1.2] — 2026-12-01

### Added
- Files opened from the file manager ("Open With", double-click, or a
  second launch) autoplay.
- Click to select tracks in the list (Ctrl/Cmd to toggle, Shift for a range);
  double-click to play.

## [0.1.1] — 2026-11-28

### Fixed
- M4A/AAC files no longer panic the decoder.
- The audio output stream can be held in Tauri's managed state
  (`OwnedStream`).
- The bundle category is set to Music, and an MSI installer target is added.

## [0.1.0] — 2026-11-28

### Added
- Initial release: folder-based library with recursive scanning, tags and
  embedded art via `lofty`, playback via `rodio` + `symphonia`, search,
  shuffle/repeat modes, a local SQLite store, and installers for Windows,
  macOS, and Linux.

[Unreleased]: https://github.com/VanguardArts/neutrino/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/VanguardArts/neutrino/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/VanguardArts/neutrino/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/VanguardArts/neutrino/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/VanguardArts/neutrino/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/VanguardArts/neutrino/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/VanguardArts/neutrino/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/VanguardArts/neutrino/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/VanguardArts/neutrino/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/VanguardArts/neutrino/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/VanguardArts/neutrino/releases/tag/v0.1.0
