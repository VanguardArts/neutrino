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
mod error;
mod library;
mod m3u;
mod media;
mod metadata;
mod paths;
mod playlist;
mod safe_write;
mod spectrum;
mod store;
mod textfile;

use std::sync::Mutex;

use tauri::{Emitter, Manager};

use crate::audio::Player;
use crate::library::LibraryIndex;
use crate::store::StoreState;

/// Buffers audio file paths opened from outside the app (via a double-click in
/// a file manager, "Open With", or a second `neutrino <file>` invocation on a
/// running instance). The frontend drains it once on cold start via
/// `take_opened_files` and receives subsequent files through the `open-file`
/// event.
pub(crate) struct PendingFiles(Mutex<Vec<String>>);

/// Returns true when `arg` looks like an audio file path (by extension).
fn is_audio_arg(arg: &str) -> bool {
    paths::is_audio_path(std::path::Path::new(arg))
}

/// Picks the audio-file arguments out of an argv tail and makes them absolute
/// against `cwd` (the working directory of the process that received them).
fn audio_args(args: impl IntoIterator<Item = String>, cwd: &std::path::Path) -> Vec<String> {
    args.into_iter()
        .filter(|a| is_audio_arg(a))
        .map(|a| paths::absolutize(&a, cwd).to_string_lossy().into_owned())
        .collect()
}

/// Registers Neutrino's own commands.
fn with_commands<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        commands::scan_folder,
        commands::library_cached,
        commands::track_cover,
        commands::track_artwork,
        commands::read_track,
        commands::read_tracks,
        commands::track_metadata,
        commands::write_track_metadata,
        commands::update_track_tags,
        commands::track_lyrics,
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
        commands::playlist_move_tracks,
        commands::playlist_import,
        commands::playlist_export,
        commands::playlist_add_tracks,
        commands::playlist_remove_tracks,
        commands::show_in_file_manager,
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
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            // Relative paths are relative to the *second* instance's cwd.
            let files = audio_args(argv.into_iter().skip(1), std::path::Path::new(&cwd));
            deliver_files(app, files);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        // In-app updates from signed GitHub releases (see `plugins.updater` in
        // tauri.conf.json), and `relaunch()` after installing one.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // The audio engine is opened once, up front, so the first "play"
            // is immediate. The SQLite store opens lazily on first use.
            let player = Player::new().map_err(std::io::Error::other)?;
            app.manage(Mutex::new(player));

            let data_dir = app.path().app_data_dir().map_err(std::io::Error::other)?;
            app.manage(StoreState::new(data_dir.clone()));
            app.manage(LibraryIndex::new(data_dir.clone()));

            // Cold-start: files passed on the command line (double-clicking a
            // file when Neutrino is the default handler). The frontend drains
            // this buffer once after mount.
            let cwd = std::env::current_dir().unwrap_or_default();
            let pending = audio_args(std::env::args().skip(1), &cwd);
            app.manage(PendingFiles(Mutex::new(pending)));

            // OS media keys + Now Playing (MPRIS / SMTC / Now Playing). The
            // publisher thread and `set_mode` both read the playback mode, so
            // it must be managed before either can run.
            app.manage(Mutex::new(crate::media::PlaybackMode::default()));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_args_filters_and_absolutizes() {
        let cwd = std::env::temp_dir();
        let abs = cwd.join("b.FLAC").to_string_lossy().into_owned();
        let got = audio_args(
            vec![
                "--flag".to_string(),
                "a.mp3".to_string(),
                abs.clone(),
                "notes.txt".to_string(),
            ],
            &cwd,
        );
        assert_eq!(
            got,
            vec![cwd.join("a.mp3").to_string_lossy().into_owned(), abs]
        );
    }
}
