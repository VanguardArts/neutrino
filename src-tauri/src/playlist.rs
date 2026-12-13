//! Named playlists, stored in the existing SQLite key-value store.
//!
//! A playlist is a JSON blob `{ name, paths: Vec<String> }` keyed by a unique
//! id under the `playlists` collection. Track paths are resolved to full
//! [`Track`] metadata on read so the frontend never has to do N round-trips.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::metadata::{read_track, Track};
use crate::store::StoreState;

const COLLECTION: &str = "playlists";

#[derive(Serialize, Deserialize)]
struct PlaylistData {
    name: String,
    #[serde(default)]
    paths: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistInfo {
    pub id: String,
    pub name: String,
    pub track_count: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub tracks: Vec<Track>,
}

fn new_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{n:x}")
}

fn read_data(store: &StoreState, id: &str) -> Result<Option<PlaylistData>, String> {
    match store.get(COLLECTION, id)? {
        Some(raw) => serde_json::from_str(&raw)
            .map(Some)
            .map_err(|e| format!("parse playlist: {e}")),
        None => Ok(None),
    }
}

fn write_data(store: &StoreState, id: &str, data: &PlaylistData) -> Result<(), String> {
    let raw = serde_json::to_string(data).map_err(|e| format!("encode playlist: {e}"))?;
    store.set(COLLECTION, id, &raw)
}

pub fn list(store: &StoreState) -> Result<Vec<PlaylistInfo>, String> {
    let ids = store.keys(COLLECTION)?;
    let mut out = Vec::new();
    for id in ids {
        if let Some(data) = read_data(store, &id)? {
            out.push(PlaylistInfo {
                id,
                name: data.name,
                track_count: data.paths.len(),
            });
        }
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

pub fn create(store: &StoreState, name: &str) -> Result<PlaylistInfo, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("playlist name cannot be empty".to_string());
    }
    let id = new_id();
    write_data(
        store,
        &id,
        &PlaylistData {
            name: name.clone(),
            paths: Vec::new(),
        },
    )?;
    Ok(PlaylistInfo {
        id,
        name,
        track_count: 0,
    })
}

pub fn delete(store: &StoreState, id: &str) -> Result<(), String> {
    store.delete(COLLECTION, id)
}

pub fn rename(store: &StoreState, id: &str, name: &str) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("playlist name cannot be empty".to_string());
    }
    let mut data = read_data(store, id)?.ok_or_else(|| "playlist not found".to_string())?;
    data.name = name;
    write_data(store, id, &data)
}

/// Replaces a playlist's ordered track list (used for add/remove/reorder).
pub fn set_tracks(
    store: &StoreState,
    id: &str,
    paths: Vec<String>,
) -> Result<PlaylistInfo, String> {
    let mut data = read_data(store, id)?.ok_or_else(|| "playlist not found".to_string())?;
    data.paths = paths;
    let count = data.paths.len();
    write_data(store, id, &data)?;
    Ok(PlaylistInfo {
        id: id.to_string(),
        name: data.name,
        track_count: count,
    })
}

/// Resolves a playlist's paths to full track metadata (missing files skipped).
pub fn get(store: &StoreState, id: &str) -> Result<Playlist, String> {
    let data = read_data(store, id)?.ok_or_else(|| "playlist not found".to_string())?;
    let mut tracks = Vec::with_capacity(data.paths.len());
    for path in &data.paths {
        // Skip files that no longer exist so stale entries don't pollute the view.
        if !std::path::Path::new(path).exists() {
            continue;
        }
        tracks.push(read_track(std::path::Path::new(path)));
    }
    Ok(Playlist {
        id: id.to_string(),
        name: data.name,
        tracks,
    })
}
