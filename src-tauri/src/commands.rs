//! Tauri commands — the native API the web UI calls.
//!
//! Every command returns `Result<_, String>`; errors surface to the frontend as
//! a plain string and are shown non-fatally.

use std::sync::Mutex;

use tauri::State;

use crate::audio::{Player, PlayerState};
use crate::metadata::{
    read_artwork, read_metadata, scan_folder as scan, write_metadata, EditableTags, Track,
    TrackMetadata,
};
use crate::spectrum::SpectrumFrame;
use crate::store::StoreState;
use crate::PendingFiles;

#[tauri::command]
pub fn scan_folder(dir: String) -> Result<Vec<Track>, String> {
    scan(&dir)
}

#[tauri::command]
pub fn track_artwork(path: String) -> Result<Option<String>, String> {
    read_artwork(&path)
}

#[tauri::command]
pub fn read_track(path: String) -> Result<Track, String> {
    Ok(crate::metadata::read_track(std::path::Path::new(&path)))
}

#[tauri::command]
pub fn track_metadata(path: String) -> Result<TrackMetadata, String> {
    read_metadata(&path)
}

#[tauri::command]
pub fn write_track_metadata(path: String, edits: EditableTags) -> Result<(), String> {
    write_metadata(&path, edits)
}

#[tauri::command]
pub fn take_opened_files(state: State<'_, PendingFiles>) -> Result<Vec<String>, String> {
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "pending files lock poisoned".to_string())?;
    Ok(std::mem::take(&mut *guard))
}

#[tauri::command]
pub fn play(player: State<'_, Mutex<Player>>, path: String) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.play(&path)
}

#[tauri::command]
pub fn pause(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.pause();
    Ok(())
}

#[tauri::command]
pub fn resume(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.resume();
    Ok(())
}

#[tauri::command]
pub fn stop(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.stop();
    Ok(())
}

#[tauri::command]
pub fn seek(player: State<'_, Mutex<Player>>, secs: f64) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.seek(secs)
}

#[tauri::command]
pub fn set_volume(player: State<'_, Mutex<Player>>, volume: f32) -> Result<(), String> {
    player.lock().map_err(|_| "player lock poisoned".to_string())?.set_volume(volume);
    Ok(())
}

#[tauri::command]
pub fn get_state(player: State<'_, Mutex<Player>>) -> Result<PlayerState, String> {
    Ok(player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .state())
}

#[tauri::command]
pub fn get_spectrum(player: State<'_, Mutex<Player>>) -> Result<SpectrumFrame, String> {
    Ok(player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .spectrum())
}

#[tauri::command]
pub fn store_get(store: State<'_, StoreState>, collection: String, key: String) -> Result<Option<String>, String> {
    store.get(&collection, &key)
}

#[tauri::command]
pub fn store_set(
    store: State<'_, StoreState>,
    collection: String,
    key: String,
    value: String,
) -> Result<(), String> {
    store.set(&collection, &key, &value)
}

#[tauri::command]
pub fn store_keys(store: State<'_, StoreState>, collection: String) -> Result<Vec<String>, String> {
    store.keys(&collection)
}
