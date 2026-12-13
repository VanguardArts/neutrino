//! Tauri commands — the native API the web UI calls.
//!
//! Every command returns `Result<_, String>`; errors surface to the frontend as
//! a plain string and are shown non-fatally.

use std::sync::Mutex;

use tauri::State;

use crate::audio::{Player, PlayerState, ReplayGainMode};
use crate::eq::EqSettings;
use crate::media::PlaybackMode as MediaPlaybackMode;
use crate::metadata::{
    read_artwork, read_metadata, scan_folder as scan, write_metadata, EditableTags, Track,
    TrackMetadata,
};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayGainSettings {
    pub mode: String,
    pub preamp_db: f32,
}
use crate::playlist::{Playlist, PlaylistInfo};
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
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .play(&path)
}

#[tauri::command]
pub fn pause(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .pause();
    Ok(())
}

#[tauri::command]
pub fn enqueue_next(player: State<'_, Mutex<Player>>, path: String) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .enqueue_next(&path)
}

#[tauri::command]
pub fn resume(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .resume();
    Ok(())
}

#[tauri::command]
pub fn stop(player: State<'_, Mutex<Player>>) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .stop();
    Ok(())
}

#[tauri::command]
pub fn seek(player: State<'_, Mutex<Player>>, secs: f64) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .seek(secs)
}

#[tauri::command]
pub fn set_volume(player: State<'_, Mutex<Player>>, volume: f32) -> Result<(), String> {
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .set_volume(volume);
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
pub fn set_eq(
    player: State<'_, Mutex<Player>>,
    gains: Vec<f32>,
    enabled: bool,
) -> Result<(), String> {
    if gains.len() != crate::eq::EQ_BANDS {
        return Err(format!("expected {} EQ bands", crate::eq::EQ_BANDS));
    }
    let mut arr = [0.0f32; crate::eq::EQ_BANDS];
    for (i, g) in gains.iter().enumerate() {
        arr[i] = g.clamp(-12.0, 12.0);
    }
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .set_eq(arr, enabled);
    Ok(())
}

#[tauri::command]
pub fn get_eq(player: State<'_, Mutex<Player>>) -> Result<EqSettings, String> {
    let (gains, enabled) = player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .eq();
    Ok(EqSettings { gains, enabled })
}

#[tauri::command]
pub fn set_replay_gain(
    player: State<'_, Mutex<Player>>,
    mode: String,
    preamp_db: f32,
) -> Result<(), String> {
    let mode = ReplayGainMode::from_str(&mode)
        .ok_or_else(|| format!("unknown replay gain mode: {mode}"))?;
    player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .set_replay_gain(mode, preamp_db);
    Ok(())
}

#[tauri::command]
pub fn get_replay_gain(player: State<'_, Mutex<Player>>) -> Result<ReplayGainSettings, String> {
    let (mode, preamp_db) = player
        .lock()
        .map_err(|_| "player lock poisoned".to_string())?
        .replay_gain();
    Ok(ReplayGainSettings {
        mode: mode.as_str().to_string(),
        preamp_db,
    })
}

#[tauri::command]
pub fn set_mode(state: State<'_, Mutex<MediaPlaybackMode>>, mode: String) -> Result<(), String> {
    let mut guard = state.lock().map_err(|_| "mode lock poisoned".to_string())?;
    *guard = MediaPlaybackMode::from_str(&mode);
    Ok(())
}

#[tauri::command]
pub fn store_get(
    store: State<'_, StoreState>,
    collection: String,
    key: String,
) -> Result<Option<String>, String> {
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

#[tauri::command]
pub fn playlist_list(store: State<'_, StoreState>) -> Result<Vec<PlaylistInfo>, String> {
    crate::playlist::list(&store)
}

#[tauri::command]
pub fn playlist_create(store: State<'_, StoreState>, name: String) -> Result<PlaylistInfo, String> {
    crate::playlist::create(&store, &name)
}

#[tauri::command]
pub fn playlist_delete(store: State<'_, StoreState>, id: String) -> Result<(), String> {
    crate::playlist::delete(&store, &id)
}

#[tauri::command]
pub fn playlist_rename(
    store: State<'_, StoreState>,
    id: String,
    name: String,
) -> Result<(), String> {
    crate::playlist::rename(&store, &id, &name)
}

#[tauri::command]
pub fn playlist_get(store: State<'_, StoreState>, id: String) -> Result<Playlist, String> {
    crate::playlist::get(&store, &id)
}

#[tauri::command]
pub fn playlist_set_tracks(
    store: State<'_, StoreState>,
    id: String,
    paths: Vec<String>,
) -> Result<PlaylistInfo, String> {
    crate::playlist::set_tracks(&store, &id, paths)
}
