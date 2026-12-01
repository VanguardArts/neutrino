//! Neutrino — the desktop shell.
//!
//! One window running the React web app, plus the native pieces a browser
//! cannot provide: an audio engine (decoding + playback via `rodio` +
//! `symphonia`), tag/album-art reading (`lofty`), and a small SQLite
//! key-value store for local persistence.

mod audio;
mod commands;
mod decoder;
mod eq;
mod media;
mod metadata;
mod playlist;
mod spectrum;
mod store;

use std::sync::Mutex;

use tauri::{Emitter, Manager};

use crate::audio::Player;
use crate::store::StoreState;

/// Buffers audio file paths opened from outside the app (via a double-click in
/// a file manager, "Open With", or a second `neutrino <file>` invocation on a
/// running instance). The frontend drains it once on cold start via
/// `take_opened_files` and receives subsequent files through the `open-file`
/// event.
pub(crate) struct PendingFiles(Mutex<Vec<String>>);

/// Returns true when `arg` looks like an audio file path (by extension).
fn is_audio_arg(arg: &str) -> bool {
    std::path::Path::new(arg)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| metadata::AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Registers Neutrino's own commands.
fn with_commands<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        commands::scan_folder,
        commands::track_artwork,
        commands::read_track,
        commands::track_metadata,
        commands::write_track_metadata,
        commands::take_opened_files,
        commands::play,
        commands::pause,
        commands::enqueue_next,
        commands::resume,
        commands::stop,
        commands::seek,
        commands::set_volume,
        commands::get_state,
        commands::get_spectrum,
        commands::set_eq,
        commands::get_eq,
        commands::set_replay_gain,
        commands::get_replay_gain,
        commands::set_mode,
        commands::store_get,
        commands::store_set,
        commands::store_keys,
        commands::playlist_list,
        commands::playlist_create,
        commands::playlist_delete,
        commands::playlist_rename,
        commands::playlist_get,
        commands::playlist_set_tracks,
    ])
}

/// Pushes newly-opened paths into the pending buffer and notifies the webview.
fn deliver_files(app: &tauri::AppHandle, files: Vec<String>) {
    if files.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<PendingFiles>() {
        if let Ok(mut guard) = state.0.lock() {
            guard.extend(files.iter().cloned());
        }
    }
    let _ = app.emit("open-file", files);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    let app = with_commands(builder)
        // Must be registered FIRST so it intercepts a second launch's argv.
        .plugin(tauri_plugin_single_instance::init(
            |app, argv, _cwd| {
                let files: Vec<String> = argv
                    .into_iter()
                    .skip(1)
                    .filter(|a| is_audio_arg(a))
                    .collect();
                deliver_files(app, files);
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .setup(|app| {
            // The audio engine is opened once, up front, so the first "play"
            // is immediate. The SQLite store opens lazily on first use.
            let player = Player::new().map_err(std::io::Error::other)?;
            app.manage(Mutex::new(player));

            let data_dir = app.path().app_data_dir().map_err(std::io::Error::other)?;
            app.manage(StoreState::new(data_dir.clone()));

            // Cold-start: files passed on the command line (double-clicking a
            // file when Neutrino is the default handler). The frontend drains
            // this buffer once after mount.
            let pending: Vec<String> = std::env::args()
                .skip(1)
                .filter(|a| is_audio_arg(a))
                .collect();
            app.manage(PendingFiles(Mutex::new(pending)));

            // OS media keys + Now Playing (MPRIS / SMTC / Now Playing).
            crate::media::init(app.handle(), data_dir);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Neutrino");

    app.run(|app, event| {
        // macOS: files delivered via Finder "Open With" / dock drop. The
        // `Opened` variant only exists on Apple targets, so gate it to keep
        // Linux/Windows buildable.
        #[cfg(target_os = "macos")]
        match event {
            tauri::RunEvent::Opened { urls } => {
                let files: Vec<String> = urls
                    .into_iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .filter(|a| is_audio_arg(a))
                    .collect();
                deliver_files(app, files);
            }
            _ => {}
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = app;
            let _ = event;
        }
    });
}
