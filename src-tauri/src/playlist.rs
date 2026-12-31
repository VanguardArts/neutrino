//! Named playlists, stored in the existing SQLite key-value store.
//!
//! A playlist is a JSON blob `{ name, paths: Vec<String> }` keyed by a unique
//! id under the `playlists` collection. Track paths are resolved to full
//! [`Track`] metadata on read so the frontend never has to do N round-trips.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::library::LibraryIndex;
use crate::m3u;
use crate::metadata::Track;
use crate::paths::resolve_audio_file;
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

fn read_data(store: &StoreState, id: &str) -> Result<Option<PlaylistData>, AppError> {
    match store.get(COLLECTION, id).map_err(AppError::store)? {
        Some(raw) => serde_json::from_str(&raw)
            .map(Some)
            .map_err(|e| AppError::store(format!("parse playlist: {e}"))),
        None => Ok(None),
    }
}

fn write_data(store: &StoreState, id: &str, data: &PlaylistData) -> Result<(), AppError> {
    let raw = serde_json::to_string(data)
        .map_err(|e| AppError::internal(format!("encode playlist: {e}")))?;
    store.set(COLLECTION, id, &raw).map_err(AppError::store)
}

pub fn list(store: &StoreState) -> Result<Vec<PlaylistInfo>, AppError> {
    let ids = store.keys(COLLECTION).map_err(AppError::store)?;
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

pub fn create(store: &StoreState, name: &str) -> Result<PlaylistInfo, AppError> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::invalid("playlist name cannot be empty"));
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

pub fn delete(store: &StoreState, id: &str) -> Result<(), AppError> {
    store.delete(COLLECTION, id).map_err(AppError::store)
}

pub fn rename(store: &StoreState, id: &str, name: &str) -> Result<(), AppError> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::invalid("playlist name cannot be empty"));
    }
    let mut data = read_data(store, id)?.ok_or_else(not_found)?;
    data.name = name;
    write_data(store, id, &data)
}

/// Moves `paths`, in the order given, to just before the entry `before`, or to
/// the end. Works on the **stored** list, so entries whose files are temporarily
/// missing keep their place.
pub fn move_tracks(
    store: &StoreState,
    id: &str,
    paths: &[String],
    before: Option<&str>,
) -> Result<(), AppError> {
    let mut data = read_data(store, id)?.ok_or_else(not_found)?;
    let stored: std::collections::HashSet<&String> = data.paths.iter().collect();
    let moving: Vec<String> = paths
        .iter()
        .filter(|p| stored.contains(p))
        .cloned()
        .collect();
    let moved: std::collections::HashSet<&String> = moving.iter().collect();
    if before.is_some_and(|b| moved.iter().any(|m| *m == b)) {
        return Err(AppError::invalid("cannot move a track before itself"));
    }
    let mut rest: Vec<String> = data
        .paths
        .iter()
        .filter(|p| !moved.contains(p))
        .cloned()
        .collect();
    let at = match before {
        Some(b) => rest
            .iter()
            .position(|p| p == b)
            .ok_or_else(|| AppError::invalid("that track is not in the playlist"))?,
        None => rest.len(),
    };
    rest.splice(at..at, moving);
    data.paths = rest;
    write_data(store, id, &data)
}

/// Appends `paths` to the playlist's **stored** list, skipping paths that are
/// already present (order preserved). Unlike rebuilding the list from
/// [`get`]'s output, this keeps entries whose files are temporarily missing
/// (an unmounted drive), which `get` hides from the view.
pub fn add_tracks(
    store: &StoreState,
    id: &str,
    paths: Vec<String>,
) -> Result<PlaylistInfo, AppError> {
    let mut data = read_data(store, id)?.ok_or_else(not_found)?;
    let mut seen: std::collections::HashSet<String> = data.paths.iter().cloned().collect();
    for p in paths {
        if !p.trim().is_empty() && seen.insert(p.clone()) {
            data.paths.push(p);
        }
    }
    let count = data.paths.len();
    write_data(store, id, &data)?;
    Ok(PlaylistInfo {
        id: id.to_string(),
        name: data.name,
        track_count: count,
    })
}

/// Removes `paths` from the playlist's **stored** list. Like [`add_tracks`], it
/// leaves entries whose files are temporarily missing alone.
pub fn remove_tracks(
    store: &StoreState,
    id: &str,
    paths: &[String],
) -> Result<PlaylistInfo, AppError> {
    let mut data = read_data(store, id)?.ok_or_else(not_found)?;
    let gone: std::collections::HashSet<&String> = paths.iter().collect();
    data.paths.retain(|p| !gone.contains(p));
    let count = data.paths.len();
    write_data(store, id, &data)?;
    Ok(PlaylistInfo {
        id: id.to_string(),
        name: data.name,
        track_count: count,
    })
}

fn not_found() -> AppError {
    AppError::not_found("playlist not found")
}

/// Resolves a playlist's paths to full track metadata. Files that no longer
/// exist are skipped, so stale entries don't pollute the view.
pub fn get(store: &StoreState, index: &LibraryIndex, id: &str) -> Result<Playlist, AppError> {
    let data = read_data(store, id)?.ok_or_else(not_found)?;
    let paths: Vec<PathBuf> = data.paths.iter().map(PathBuf::from).collect();
    Ok(Playlist {
        id: id.to_string(),
        name: data.name,
        tracks: index.read(&paths),
    })
}

/// The result of importing a playlist file.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub playlist: PlaylistInfo,
    /// Entries left out because the file does not exist or is not supported.
    pub missing: usize,
}

/// Creates a playlist from an M3U file.
pub fn import(store: &StoreState, file: &str) -> Result<Imported, AppError> {
    let (name, entries) = m3u::read(file)?;
    let total = entries.len();
    let paths: Vec<String> = entries
        .into_iter()
        .flatten()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|p| resolve_audio_file(p).is_ok())
        .collect();
    if paths.is_empty() {
        return Err(AppError::invalid(
            "none of the tracks in this playlist were found",
        ));
    }
    let missing = total - paths.len();
    let name = if name.trim().is_empty() {
        "Imported playlist"
    } else {
        &name
    };
    let created = create(store, name)?;
    let playlist = add_tracks(store, &created.id, paths)?;
    Ok(Imported { playlist, missing })
}

/// Writes a playlist to an M3U file, including entries whose files are
/// temporarily missing. Returns the path written.
pub fn export(
    store: &StoreState,
    index: &LibraryIndex,
    id: &str,
    file: &str,
) -> Result<PathBuf, AppError> {
    let data = read_data(store, id)?.ok_or_else(not_found)?;
    let paths: Vec<PathBuf> = data.paths.iter().map(PathBuf::from).collect();
    let mut known: HashMap<String, Track> = index
        .read(&paths)
        .into_iter()
        .map(|t| (t.path.clone(), t))
        .collect();
    let entries: Vec<_> = data
        .paths
        .into_iter()
        .map(|p| {
            let track = known.remove(&p);
            (p, track)
        })
        .collect();
    m3u::write(file, &entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;
    use crate::paths::test_util::TempDir;

    fn store(t: &TempDir) -> StoreState {
        StoreState::new(t.path().join("data"))
    }

    fn index(t: &TempDir) -> LibraryIndex {
        LibraryIndex::new(t.path().join("data"))
    }

    #[test]
    fn create_rename_list_delete() {
        let t = TempDir::new("pl-crud");
        let s = store(&t);
        assert_eq!(create(&s, "   ").unwrap_err().kind, ErrorKind::InvalidInput);
        let b = create(&s, " beta ").unwrap();
        assert_eq!(b.name, "beta");
        let a = create(&s, "Alpha").unwrap();
        assert_ne!(a.id, b.id);
        let names: Vec<_> = list(&s).unwrap().into_iter().map(|p| p.name).collect();
        assert_eq!(names, vec!["Alpha", "beta"]); // case-insensitive sort
        rename(&s, &a.id, "Gamma").unwrap();
        assert_eq!(
            rename(&s, "nope", "x").unwrap_err().kind,
            ErrorKind::NotFound
        );
        delete(&s, &b.id).unwrap();
        let names: Vec<_> = list(&s).unwrap().into_iter().map(|p| p.name).collect();
        assert_eq!(names, vec!["Gamma"]);
    }

    #[test]
    fn add_tracks_dedupes_and_keeps_missing_entries() {
        let t = TempDir::new("pl-add");
        let s = store(&t);
        let pl = create(&s, "Mix").unwrap();
        let present = t.path().join("here.mp3");
        std::fs::write(&present, b"not really audio").unwrap();
        let present = present.to_string_lossy().into_owned();
        let missing = t
            .path()
            .join("unmounted.flac")
            .to_string_lossy()
            .into_owned();

        add_tracks(&s, &pl.id, vec![missing.clone()]).unwrap();
        let info = add_tracks(
            &s,
            &pl.id,
            vec![
                present.clone(),
                missing.clone(),
                present.clone(),
                String::new(),
            ],
        )
        .unwrap();
        assert_eq!(info.track_count, 2);

        // The view hides the missing file …
        let view = get(&s, &index(&t), &pl.id).unwrap();
        assert_eq!(view.tracks.len(), 1);
        assert_eq!(view.tracks[0].path, present);
        assert_eq!(view.tracks[0].title, "here"); // falls back to the file stem

        // … but adding more tracks never drops it from storage.
        let info = add_tracks(&s, &pl.id, vec![]).unwrap();
        assert_eq!(info.track_count, 2);
        let data = read_data(&s, &pl.id).unwrap().unwrap();
        assert_eq!(data.paths, vec![missing, present]);
    }

    #[test]
    fn remove_tracks_keeps_order_and_missing_entries() {
        let t = TempDir::new("pl-remove");
        let s = store(&t);
        let pl = create(&s, "Mix").unwrap();
        let all: Vec<String> = ["/gone/1.mp3", "/gone/2.mp3", "/gone/3.mp3"]
            .map(String::from)
            .to_vec();
        add_tracks(&s, &pl.id, all.clone()).unwrap();
        // None of these files exist, so `get` would show an empty playlist.
        let info = remove_tracks(&s, &pl.id, &[all[1].clone(), "/not/in/it.mp3".into()]).unwrap();
        assert_eq!((info.track_count, info.name.as_str()), (2, "Mix"));
        let data = read_data(&s, &pl.id).unwrap().unwrap();
        assert_eq!(data.paths, vec![all[0].clone(), all[2].clone()]);
        assert_eq!(
            remove_tracks(&s, "x", &[]).unwrap_err().kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn move_reorders_the_stored_list() {
        let t = TempDir::new("pl-move");
        let s = store(&t);
        let pl = create(&s, "Mix").unwrap();
        let all: Vec<String> = ["a", "b", "c", "d"].map(String::from).to_vec();
        add_tracks(&s, &pl.id, all.clone()).unwrap();
        let order = || read_data(&s, &pl.id).unwrap().unwrap().paths.concat();
        let mv = |paths: &[&str], before| {
            let paths: Vec<String> = paths.iter().map(|p| p.to_string()).collect();
            move_tracks(&s, &pl.id, &paths, before)
        };
        mv(&["d"], Some("b")).unwrap();
        assert_eq!(order(), "adbc");
        mv(&["a", "b"], None).unwrap();
        assert_eq!(order(), "dcab");
        // Unknown tracks are ignored, and a bad target changes nothing.
        mv(&["zzz"], Some("c")).unwrap();
        assert!(mv(&["d"], Some("zzz")).is_err());
        assert!(mv(&["d"], Some("d")).is_err());
        assert_eq!(order(), "dcab");
    }

    #[test]
    fn unknown_playlist_is_not_found() {
        let t = TempDir::new("pl-nf");
        let s = store(&t);
        assert_eq!(
            get(&s, &index(&t), "x").unwrap_err().kind,
            ErrorKind::NotFound
        );
        assert_eq!(
            move_tracks(&s, "x", &[], None).unwrap_err().kind,
            ErrorKind::NotFound
        );
        assert_eq!(
            add_tracks(&s, "x", vec![]).unwrap_err().kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn export_then_import_keeps_order_and_counts_missing() {
        let t = TempDir::new("pl-m3u");
        let s = StoreState::new(t.path().join("data"));
        let song = |n: &str| {
            let p = t.path().join(n);
            std::fs::write(&p, b"x").unwrap();
            p.to_str().unwrap().to_string()
        };
        let (b, a) = (song("b.mp3"), song("a.mp3"));
        let gone = t.path().join("gone.mp3").to_str().unwrap().to_string();
        let pl = create(&s, "Mine").unwrap();
        add_tracks(&s, &pl.id, vec![b.clone(), gone, a.clone()]).unwrap();

        let file = t.path().join("Out.m3u8");
        let file = file.to_str().unwrap();
        export(&s, &index(&t), &pl.id, file).unwrap();
        let text = std::fs::read_to_string(file).unwrap();
        assert_eq!(
            text,
            "#EXTM3U\n#EXTINF:0,b\nb.mp3\ngone.mp3\n#EXTINF:0,a\na.mp3\n"
        );

        let got = import(&s, file).unwrap();
        assert_eq!((got.playlist.name.as_str(), got.missing), ("Out", 1));
        let tracks = get(&s, &index(&t), &got.playlist.id).unwrap().tracks;
        assert_eq!(
            tracks.iter().map(|t| t.path.clone()).collect::<Vec<_>>(),
            [b, a]
        );

        // Nothing is created when no track is found.
        std::fs::write(file, "nope.mp3").unwrap();
        assert!(import(&s, file).is_err());
        assert_eq!(list(&s).unwrap().len(), 2);
    }
}
