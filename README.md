<p align="center">
  <img src="src-tauri/icons/icon.png" width="128" alt="Neutrino logo" />
</p>

<h1 align="center">Neutrino</h1>
<p align="center"><em>A beautiful, local-first music player.</em></p>

<p align="center">
  <a href="https://github.com/VanguardArts/neutrino/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg" alt="License: GPL-3.0-or-later"></a>
</p>

---

**Neutrino** is a free and open-source desktop music player in the spirit of
Winamp — simple, fast, and beautiful — but modern, cross-platform, and
**local-first**. Your music never leaves your device: there is no account, no
server, and no telemetry. The only network request Neutrino makes is the
update check, an anonymous download of `latest.json` from this repository's
GitHub Releases, which you can turn off in Settings.

📱 There is also [**Neutrino for Android**](https://github.com/VanguardArts/neutrino-android).

Built by [Vanguard Arts SRL](https://vanguardarts.vip/).

> **Status: feature complete.** No new features are planned. Neutrino still gets
> fixes for bugs, security problems and new system versions.

---

## 🖥️ Screenshots

![Album grid with the Halo visualizer and the play queue](docs/screenshots/albums.png)

| Lyrics that follow the song | Artists and the Spectrum visualizer |
| --- | --- |
| ![An open album with timed lyrics beside it](docs/screenshots/lyrics.png) | ![Artist grid with the Spectrum visualizer](docs/screenshots/artists-visualizer.png) |

| Light theme and track details | 10-band equalizer |
| --- | --- |
| ![Track list in the light theme with a selected track's details](docs/screenshots/light-theme.png) | ![Equalizer window with ten sliders](docs/screenshots/equalizer.png) |

<sub>Neutrino 0.6.0 on Linux, with made-up sample music.</sub>

## ✨ Features

- **Plays the formats you already have** — MP3 (MP1/MP2), FLAC, OGG/Vorbis, Opus,
  AAC/M4A, ALAC, WAV, AIFF, CAF, WavPack, Monkey's Audio (APE), and Matroska
  (MKV), all decoded in pure Rust ([Symphonia](https://github.com/pdeljanov/Symphonia),
  `opus-pure`, `wavicle`, `ape-decoder`; no FFmpeg or system codecs required).
- **Folder-based library** — add one or more folders and Neutrino scans them
  recursively for audio. Tags are remembered, so later starts only read what
  has changed.
- **Tracks, Albums, and Artists** — sort the track list by any column, or browse
  by cover. Albums play in disc and track order.
- **Play queue** — "Play next" and "Add to queue" on any track or album, and a
  list of what is coming up.
- **Shuffle without repeats** — every track plays once before any plays again.
- **Picks up where you left off** — the last track, position, and queue return
  when you reopen the app.
- **Full transport** — play/pause, next/previous, seek, volume, shuffle,
  repeat-all, and repeat-one.
- **Gapless playback** — consecutive tracks flow into one another without a
  gap; the next track is decoded and prerolled ahead of time so it starts the
  instant the current one ends.
- **Search** — instant filtering across title, artist, album, and filename.
- **Beautiful and quiet** — a graphite theme with a single violet accent, dark
  and light modes, 1px hairlines, and keyboard-accessible controls.
- **Live visualizer** — three styles (Halo, Oscilloscope, Spectrum) driven by a
  native FFT spectrum pipeline, with the cover art centred in the Halo, and a
  style-selection tab system.
- **Tag viewer & editor** — inspect every embedded tag field (frame-by-frame)
  and edit the standard fields (title, artist, album, album artist, genre,
  year, track, disc, composer, comment), written back natively via `lofty`
  without re-encoding the audio. Edit artist, album, genre, and more on several
  tracks at once.
- **Lyrics** — from the file's tags or an `.lrc` file next to it, following the
  song when they are timed. Nothing is looked up online.
- **Sleep timer** — pause after a while, or after the current track.
- **Playlists** — create, open, and delete named playlists; drag tracks onto
  them from the library, right-click to add, or add files and whole folders.
  Drag inside a playlist to reorder it. Import and export M3U files.
- **10-band equalizer** — real-time biquad DSP with presets, applied in the
  native playback engine (no re-encode).
- **ReplayGain** — loudness normalization from embedded track/album ReplayGain
  tags, with an optional pre-amp (Settings → Replay gain).
- **OS media keys & Now Playing** — hardware play/pause/next/previous/stop/seek
  keys and the OS media widget work via MPRIS (Linux), SMTC (Windows), and
  Now Playing (macOS), showing the current title/artist/album and its cover
  artwork.
- **Cross-platform** — native installers for Windows, macOS (Intel + Apple
  Silicon), and Linux.

> **Format notes:** Opus and WavPack are fully supported. Monkey's Audio (APE)
> is decoded for files produced by Monkey's Audio **3.99+** (format version
> 3990), which covers the vast majority of APE files in circulation; older
> 3.95–3.98 files are not yet decodable. Opus playback is mono/stereo (surround
> mapping families are not yet supported).

## 📦 Install

Prebuilt installers for **Windows, macOS, and Linux** are published on the
[**Releases**](https://github.com/VanguardArts/neutrino/releases) page.

### 🪟 Windows
Download the **`.msi`** (or **`-setup.exe`**), run it, and allow the unsigned-app
prompt if one appears.

### 🍎 macOS
Download the universal **`.dmg`** (Apple Silicon and Intel) and drag Neutrino
into Applications. Right-click → **Open** if Gatekeeper warns.

### 🐧 Linux
- **AppImage** — works on any modern distro: `chmod +x Neutrino_*_amd64.AppImage && ./Neutrino_*_amd64.AppImage`
- **Debian / Ubuntu / Mint** (`.deb`): `sudo apt install ./Neutrino_*_amd64.deb`
- **Fedora / RHEL / openSUSE** (`.rpm`): `sudo dnf install ./Neutrino-*.x86_64.rpm`

The `.deb` installs the binary at `/usr/bin/neutrino` under package name
`neutrino`.

## 🔄 Updating

Installing a newer release over an existing one upgrades it in place.

- **Debian / Ubuntu / Mint**: download the new `.deb` and run
  `sudo apt install ./Neutrino_*_amd64.deb` (or `sudo dpkg -i Neutrino_*_amd64.deb`)
  — `apt`/`dpkg` upgrades the installed `neutrino` package and keeps your
  library, playlists, and settings.
- **Fedora / RHEL / openSUSE**: `sudo dnf install ./Neutrino-*.x86_64.rpm`.
- **Windows / macOS**: download and run the new installer/dmg; it replaces the
  previous version and preserves your library.

## 🗑️ Uninstalling

> ⚠️ Neutrino's data folder holds your **playlists**, library index and
> settings. Deleting it cannot be undone. Your music files are stored elsewhere
> and are never removed.

### 🐧 Linux

**Debian / Ubuntu / Mint** — remove the app:
```bash
sudo apt remove neutrino
```
To also remove its configuration in one step, use `purge`:
```bash
sudo apt purge neutrino
```

**Fedora / RHEL / openSUSE**:
```bash
sudo dnf remove neutrino
```

**AppImage** — delete the `.AppImage` file (self-contained; nothing is
installed system-wide).

Your music library (the SQLite index), playlists, settings, and cached cover
art are stored separately under your home folder and are **not** removed by
`apt remove`/`purge`. To delete them too, run:
```bash
rm -rf ~/.local/share/com.vanguardarts.neutrino
```

### 🪟 Windows
Uninstall from **Settings → Apps → Installed apps**, or run the `-setup.exe`
installer's uninstaller. To remove the local library and settings, delete
`%APPDATA%\com.vanguardarts.neutrino`.

### 🍎 macOS
Drag Neutrino out of **Applications** to the Trash. To remove its data, delete
`~/Library/Application Support/com.vanguardarts.neutrino`.

## 🛠️ Building from source

### Prerequisites
- [Rust](https://rustup.rs) (1.80+)
- [Node.js](https://nodejs.org) 20+ and npm
- Linux only: the Tauri + audio system libraries —

  ```bash
  sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
                   librsvg2-dev patchelf pkg-config libasound2-dev libudev-dev
  ```

### Run in development
```bash
npm install
npm run tauri:dev
```

### Build release installers
```bash
npm run tauri:build
```

Artifacts land in `src-tauri/target/release/bundle/`.

## 🏗️ Architecture

| Layer | Technology | Responsibility |
| ----- | ---------- | -------------- |
| UI | React 19 + TypeScript + Vite + Tailwind CSS 4 | Presentation, queue, search, theming |
| Shell | Tauri 2 | One window, native menu/dialog, OS integration |
| Audio | `rodio` + `symphonia` | Decoding and playback (WASAPI/CoreAudio/ALSA) |
| Metadata | `lofty` | Tags, duration, embedded cover art |
| Storage | `rusqlite` (SQLite) | Local library persistence |

The web UI talks to a small set of Rust commands (`scan_folder`, `play`,
`seek`, `get_state`, `store_get`/`store_set`, …) over Tauri's IPC. All audio
and file I/O happens natively; the frontend never touches the filesystem
directly.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design and audio
pipeline, [`CONTRIBUTING.md`](CONTRIBUTING.md) for the development workflow,
and [`CHANGELOG.md`](CHANGELOG.md) for release history.

## 📜 License

Neutrino is free and open-source software, licensed under the
**GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See
[`LICENSE`](LICENSE). © 2026 [Vanguard Arts SRL](https://vanguardarts.vip/).

Portions of its design system and desktop-shell patterns derive from Vanguard
Core (© Vanguard Arts SRL) and are re-licensed by the copyright owner for use
in this project — see [`NOTICE.md`](NOTICE.md).

## Vanguard Arts

Neutrino is made by **Vanguard Arts SRL**.

- **Website:** https://vanguardarts.vip/
- **Contact and support:** https://vanguardarts.vip/contact
