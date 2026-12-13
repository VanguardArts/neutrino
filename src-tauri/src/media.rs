//! OS media controls and now-playing metadata via `playwire`.
//!
//! `playwire` is a single abstraction over Linux MPRIS (D-Bus), Windows SMTC,
//! and macOS Now Playing. We publish a `PlaybackState` snapshot on every tick
//! (title/artist/album, position, duration, playing, volume, repeat/shuffle),
//! and receive an `Event` whenever the user presses a media key or touches the
//! OS media widget. Those events are forwarded to the webview as `media-control`
//! events, because the playback queue and its mode (shuffle/repeat) live in the
//! frontend.
//!
//! `MediaControls` is `Send` but not `Sync`, so it is stored behind a `Mutex`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use playwire::{Capabilities, Event, MediaControls, PlaybackState, PlayerConfig, Repeat, Track};
use tauri::{AppHandle, Emitter, Manager};

/// Playback mode, mirroring the frontend's `mode` string. Stored in managed
/// state so the publisher can report shuffle/repeat to the OS.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PlaybackMode {
    #[default]
    Normal,
    Shuffle,
    Repeat,
    RepeatOne,
}

impl PlaybackMode {
    pub fn parse(s: &str) -> Self {
        match s {
            "shuffle" => PlaybackMode::Shuffle,
            "repeat" => PlaybackMode::Repeat,
            "repeat-one" => PlaybackMode::RepeatOne,
            _ => PlaybackMode::Normal,
        }
    }
}

/// A control the OS asked us to perform, serialized for the webview.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum MediaControl {
    Play,
    Pause,
    PlayPause,
    Stop,
    Next,
    Previous,
    SeekTo { secs: f64 },
    SeekBy { secs: f64 },
    SetVolume { volume: f64 },
    SetShuffle { shuffle: bool },
    SetRepeat { repeat: String },
    Raise,
    Quit,
}

fn map_event(event: Event) -> Option<MediaControl> {
    match event {
        Event::Play => Some(MediaControl::Play),
        Event::Pause => Some(MediaControl::Pause),
        Event::PlayPause => Some(MediaControl::PlayPause),
        Event::Stop => Some(MediaControl::Stop),
        Event::Next => Some(MediaControl::Next),
        Event::Previous => Some(MediaControl::Previous),
        Event::SeekTo(d) => Some(MediaControl::SeekTo {
            secs: d.as_secs_f64(),
        }),
        Event::SeekBy(s) => Some(MediaControl::SeekBy { secs: s }),
        Event::SetVolume(v) => Some(MediaControl::SetVolume { volume: v }),
        Event::SetShuffle(b) => Some(MediaControl::SetShuffle { shuffle: b }),
        Event::SetRepeat(r) => {
            let repeat = match r {
                Repeat::Off => "off",
                Repeat::One => "one",
                Repeat::All => "all",
            };
            Some(MediaControl::SetRepeat {
                repeat: repeat.to_string(),
            })
        }
        Event::Raise => Some(MediaControl::Raise),
        Event::Quit => Some(MediaControl::Quit),
        // `OpenUri` and any future variants are ignored for now.
        _ => None,
    }
}

/// Registers with the platform media service and starts publishing. Called once
/// from the Tauri `setup` hook. Failure (no D-Bus session, no WinRT, …) is
/// non-fatal: Neutrino simply runs without OS media controls.
pub fn init(app: &AppHandle, data_dir: PathBuf) {
    #[allow(unused_mut)] // only mutated on Windows (to attach SMTC to a window)
    let mut config = PlayerConfig::new("Neutrino")
        .desktop_entry("neutrino") // must match the installed .desktop basename (Linux)
        .track_id_prefix("/com/vanguardarts/neutrino/track");

    // SMTC attaches to a window handle on Windows.
    #[cfg(target_os = "windows")]
    {
        if let Some(window) = app.get_webview_window("main") {
            if let Ok(hwnd) = window.hwnd() {
                config = config.hwnd(hwnd.0 as u64);
            }
        }
    }

    let handle = app.clone();
    let controls = MediaControls::new(config, move |event| {
        // Runs on an OS thread (D-Bus worker / WinRT pool / main run loop): hand
        // off, don't block, and never call back into `set_state` here.
        if let Some(control) = map_event(event) {
            let _ = handle.emit("media-control", control);
        }
    });

    match controls {
        Ok(controls) => {
            app.manage(Mutex::new(controls));
            spawn_publisher(app.clone(), data_dir);
        }
        Err(e) => {
            eprintln!("[neutrino] OS media controls unavailable: {e}");
        }
    }
}

/// Cached display metadata for the audible track, refreshed only when the path
/// changes (reading tags on every 500 ms tick would be wasteful).
struct CachedMeta {
    title: String,
    artist: String,
    album: String,
    artwork_url: String,
}

/// Turn a local path into an MPRIS-safe track id (ASCII letters/digits + `_`).
fn track_id(path: &str) -> String {
    let mut out: String = path
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    if out.is_empty() {
        out = "track".to_string();
    }
    out
}

/// Deterministic FNV-1a hash of a path, used as the artwork cache filename.
fn art_hash(path: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// Extracts embedded cover art to a file in `<data_dir>/artwork` and returns a
/// `file://` URL the OS media widget can fetch. `None` when there is no art.
fn cache_artwork(data_dir: &Path, path: &str) -> Option<String> {
    let (data, ext) = crate::metadata::read_artwork_bytes(path).ok().flatten()?;
    let dir = data_dir.join("artwork");
    std::fs::create_dir_all(&dir).ok()?;
    let file = dir.join(format!("{}.{}", art_hash(path), ext));
    if !file.exists() {
        std::fs::write(&file, &data).ok()?;
    }
    Some(file_url(&file))
}

/// A correct `file://` URL for a local path: percent-encoded, and
/// `file:///C:/…` on Windows. Formatting `file://{path}` by hand produced
/// invalid URLs for any path with spaces, `#`, `%`, or non-ASCII characters, so
/// MPRIS clients failed to load the artwork for those tracks.
fn file_url(path: &Path) -> String {
    tauri::Url::from_file_path(path)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| format!("file://{}", path.to_string_lossy()))
}

fn spawn_publisher(app: AppHandle, data_dir: PathBuf) {
    std::thread::spawn(move || {
        let mut last_path: Option<String> = None;
        let mut cached: Option<CachedMeta> = None;

        loop {
            std::thread::sleep(Duration::from_millis(500));

            // Read player state and release the lock before any slow I/O.
            let player_state = app.state::<Mutex<crate::audio::Player>>();
            let mode_state = app.state::<Mutex<PlaybackMode>>();

            let (path, position, duration_secs, playing, volume) = {
                let player = match player_state.lock() {
                    Ok(p) => p,
                    Err(_) => continue,
                };
                let s = player.state();
                (
                    s.path,
                    s.position_secs,
                    s.duration_secs,
                    s.playing,
                    s.volume,
                )
            };

            let mode = match mode_state.lock() {
                Ok(m) => *m,
                Err(_) => continue,
            };

            // Refresh tags only when the audible track changes.
            if path.as_deref() != last_path.as_deref() {
                cached = path.as_deref().map(|p| {
                    let t = crate::metadata::read_track(Path::new(p));
                    CachedMeta {
                        title: t.title,
                        artist: t.artist.unwrap_or_default(),
                        album: t.album.unwrap_or_default(),
                        artwork_url: cache_artwork(&data_dir, p).unwrap_or_default(),
                    }
                });
                last_path = path.clone();
            }

            let track = path.as_deref().map(|p| {
                let meta = cached.as_ref();
                Track {
                    id: track_id(p),
                    title: meta.map(|m| m.title.clone()).unwrap_or_default(),
                    artists: meta
                        .and_then(|m| {
                            if m.artist.is_empty() {
                                None
                            } else {
                                Some(vec![m.artist.clone()])
                            }
                        })
                        .unwrap_or_default(),
                    album: meta.map(|m| m.album.clone()).unwrap_or_default(),
                    artwork_url: meta.map(|m| m.artwork_url.clone()).unwrap_or_default(),
                    url: file_url(Path::new(p)),
                }
            });

            let repeat = match mode {
                PlaybackMode::Repeat => Repeat::All,
                PlaybackMode::RepeatOne => Repeat::One,
                _ => Repeat::Off,
            };
            let shuffle = mode == PlaybackMode::Shuffle;

            let state = PlaybackState {
                track,
                playing,
                position: Duration::from_secs_f64(position.max(0.0)),
                duration: if duration_secs > 0.0 {
                    Some(Duration::from_secs_f64(duration_secs))
                } else {
                    None
                },
                volume: volume.clamp(0.0, 1.0) as f64,
                repeat,
                shuffle,
                capabilities: Capabilities {
                    can_go_next: true,
                    can_go_previous: true,
                    can_seek: true,
                },
            };

            {
                let media_state = app.state::<Mutex<MediaControls>>();
                let mut media = match media_state.lock() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                // Errors here are transient (D-Bus hiccups); ignore and retry
                // on the next tick.
                let _ = media.set_state(&state);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_mode_parse_matches_frontend_strings() {
        assert_eq!(PlaybackMode::parse("shuffle"), PlaybackMode::Shuffle);
        assert_eq!(PlaybackMode::parse("repeat"), PlaybackMode::Repeat);
        assert_eq!(PlaybackMode::parse("repeat-one"), PlaybackMode::RepeatOne);
        assert_eq!(PlaybackMode::parse("normal"), PlaybackMode::Normal);
        assert_eq!(PlaybackMode::parse("???"), PlaybackMode::Normal);
    }

    #[test]
    fn track_id_is_mpris_safe() {
        let id = track_id("/music/Björk – Jóga (live) #2.flac");
        assert!(
            id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'),
            "{id}"
        );
        assert_eq!(track_id(""), "track");
    }

    #[test]
    fn art_hash_is_stable_and_distinct() {
        assert_eq!(art_hash("/a.mp3"), art_hash("/a.mp3"));
        assert_ne!(art_hash("/a.mp3"), art_hash("/b.mp3"));
        assert_eq!(art_hash("").len(), 16);
        // FNV-1a 64 of the empty string is the offset basis.
        assert_eq!(art_hash(""), "cbf29ce484222325");
    }

    #[cfg(unix)]
    #[test]
    fn file_url_percent_encodes() {
        assert_eq!(
            file_url(Path::new("/music/My Album/#1 100%.flac")),
            "file:///music/My%20Album/%231%20100%25.flac"
        );
        assert_eq!(
            file_url(Path::new("/m/Björk.mp3")),
            "file:///m/Bj%C3%B6rk.mp3"
        );
    }

    #[cfg(windows)]
    #[test]
    fn file_url_windows_drive() {
        assert_eq!(
            file_url(Path::new(r"C:\Music\a b.mp3")),
            "file:///C:/Music/a%20b.mp3"
        );
    }

    #[test]
    fn media_events_map_to_frontend_actions() {
        let json = |e| serde_json::to_value(map_event(e).unwrap()).unwrap();
        assert_eq!(json(Event::PlayPause)["action"], "playPause");
        assert_eq!(json(Event::SeekBy(-5.0))["secs"], -5.0);
        let r = json(Event::SetRepeat(Repeat::One));
        assert_eq!(r["action"], "setRepeat");
        assert_eq!(r["repeat"], "one");
        assert_eq!(json(Event::SetShuffle(true))["shuffle"], true);
    }
}
