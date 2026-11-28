//! Neutrino — the desktop shell.
//!
//! One window running the React web app, plus the native pieces a browser
//! cannot provide: an audio engine (decoding + playback via `rodio` +
//! `symphonia`), tag/album-art reading (`lofty`), and a small SQLite
//! key-value store for local persistence.

mod audio;
mod commands;
mod decoder;
mod metadata;
mod store;

use std::sync::Mutex;

use tauri::Manager;

use crate::audio::Player;
use crate::store::StoreState;

/// Registers Neutrino's own commands.
fn with_commands<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        commands::scan_folder,
        commands::track_artwork,
        commands::play,
        commands::pause,
        commands::resume,
        commands::stop,
        commands::seek,
        commands::set_volume,
        commands::get_state,
        commands::store_get,
        commands::store_set,
        commands::store_keys,
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    let app = with_commands(builder)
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
            app.manage(StoreState::new(data_dir));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Neutrino");

    app.run(|_app, _event| {});
}
