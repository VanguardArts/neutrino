//! Tauri commands — the native API the web UI calls.
//!
//! Every command returns `Result<_, AppError>`; errors reach the frontend as
//! `{ kind, message }` (see [`crate::error`]) and are shown as toasts.
//!
//! Commands that do file I/O (scanning, tag reading/writing, artwork, playlist
//! resolution) are `async` and run their work on the blocking thread pool:
//! Tauri executes *synchronous* commands on the main thread, where a slow
//! scan would freeze the window. The same goes for opening a file to play it;
//! the remaining playback commands only take the player lock briefly.
//!
//! Every path received from the webview goes through [`crate::paths`] first.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, State};

use crate::audio::{Player, PlayerState, ReplayGainMode};
use crate::eq::EqSettings;
use crate::error::{AppError, CmdResult};
use crate::library::LibraryIndex;
use crate::media::PlaybackMode as MediaPlaybackMode;
use crate::metadata::{
    read_artwork, read_lyrics, read_metadata, write_metadata, EditableTags, TagChanges, Track,
    TrackMetadata,
};
use crate::paths::{resolve_audio_file, resolve_dir};
use crate::playlist::{Imported, Playlist, PlaylistInfo};
use crate::spectrum::SpectrumFrame;
use crate::store::StoreState;
use crate::PendingFiles;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayGainSettings {
    pub mode: String,
    pub preamp_db: f32,
}

const MAX_LYRICS_BYTES: u64 = 1024 * 1024;

/// Runs blocking work on Tauri's blocking pool and flattens the join error.
async fn blocking<T, F>(f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> CmdResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::internal(format!("background task failed: {e}")))?
}

fn lock_player<'a>(
    player: &'a State<'_, Mutex<Player>>,
) -> CmdResult<std::sync::MutexGuard<'a, Player>> {
    player.lock().map_err(|_| AppError::poisoned("player"))
}

fn require_finite(name: &str, v: f64) -> CmdResult<()> {
    if v.is_finite() {
        Ok(())
    } else {
        Err(AppError::invalid(format!("{name} must be a finite number")))
    }
}

/// Re-checks that a file still exists after a lower-level failure, so a file
/// deleted or unmounted mid-read reports `notFound` instead of a parser error.
fn classify(path: &str, err: String, kind: fn(String) -> AppError) -> AppError {
    if std::path::Path::new(path).exists() {
        kind(err)
    } else {
        AppError::not_found(format!("{path} no longer exists"))
    }
}

fn decode_err(e: String) -> AppError {
    AppError::decode(e)
}

fn metadata_err(e: String) -> AppError {
    AppError::metadata(e)
}

// ---- library & tags ---------------------------------------------------------

/// Finds every track in a folder. Files that have not changed since the last
/// scan are not read again.
#[tauri::command]
pub async fn scan_folder<R: tauri::Runtime>(
    app: AppHandle<R>,
    dir: String,
) -> CmdResult<Vec<Track>> {
    blocking(move || {
        let root = resolve_dir(&dir)?;
        app.state::<LibraryIndex>()
            .scan(&root)
            .map_err(AppError::io)
    })
    .await
}

/// What the last scan of these folders found: instant, but maybe out of date.
#[tauri::command]
pub async fn library_cached<R: tauri::Runtime>(
    app: AppHandle<R>,
    dirs: Vec<String>,
) -> CmdResult<Vec<Track>> {
    blocking(move || {
        // A folder that is gone, such as an unplugged drive, shows no tracks.
        let dirs: Vec<_> = dirs.iter().filter_map(|d| resolve_dir(d).ok()).collect();
        Ok(app.state::<LibraryIndex>().cached(&dirs))
    })
    .await
}

/// A thumbnail of a track's cover, for the album grid.
#[tauri::command]
pub async fn track_cover<R: tauri::Runtime>(
    app: AppHandle<R>,
    path: String,
) -> CmdResult<Option<String>> {
    blocking(move || {
        let path = resolve_audio_file(&path)?;
        Ok(app.state::<LibraryIndex>().cover(&path))
    })
    .await
}

#[tauri::command]
pub async fn track_artwork(path: String) -> CmdResult<Option<String>> {
    blocking(move || {
        resolve_audio_file(&path)?;
        read_artwork(&path).map_err(|e| classify(&path, e, metadata_err))
    })
    .await
}

#[tauri::command]
pub async fn read_track(path: String) -> CmdResult<Track> {
    blocking(move || {
        let p = resolve_audio_file(&path)?;
        Ok(crate::metadata::read_track(&p))
    })
    .await
}

/// Reads several tracks, in order. Files that no longer exist are left out.
#[tauri::command]
pub async fn read_tracks<R: tauri::Runtime>(
    app: AppHandle<R>,
    paths: Vec<String>,
) -> CmdResult<Vec<Track>> {
    blocking(move || {
        let paths: Vec<_> = paths
            .iter()
            .filter_map(|p| resolve_audio_file(p).ok())
            .collect();
        Ok(app.state::<LibraryIndex>().read(&paths))
    })
    .await
}

#[tauri::command]
pub async fn track_metadata(path: String) -> CmdResult<TrackMetadata> {
    blocking(move || {
        resolve_audio_file(&path)?;
        read_metadata(&path).map_err(|e| classify(&path, e, metadata_err))
    })
    .await
}

#[tauri::command]
pub async fn write_track_metadata(path: String, edits: EditableTags) -> CmdResult<()> {
    blocking(move || {
        resolve_audio_file(&path)?;
        write_metadata(&path, edits).map_err(|e| classify(&path, e, metadata_err))
    })
    .await
}

/// Changes only the given tags of a file. For editing several tracks at once.
#[tauri::command]
pub async fn update_track_tags(path: String, changes: TagChanges) -> CmdResult<()> {
    blocking(move || {
        resolve_audio_file(&path)?;
        write_metadata(&path, changes).map_err(|e| classify(&path, e, metadata_err))
    })
    .await
}

/// A track's lyrics: an `.lrc` file of the same name next to it, or else the
/// ones in its tags.
#[tauri::command]
pub async fn track_lyrics(path: String) -> CmdResult<Option<String>> {
    blocking(move || {
        let file = resolve_audio_file(&path)?;
        for ext in ["lrc", "LRC"] {
            let lrc = file.with_extension(ext);
            if lrc.is_file() {
                match crate::textfile::read(&lrc, MAX_LYRICS_BYTES) {
                    Ok(text) => return Ok(Some(text)),
                    Err(e) => eprintln!("[neutrino] lyrics file: {}", e.message),
                }
            }
        }
        read_lyrics(&file).map_err(|e| classify(&path, e, metadata_err))
    })
    .await
}

/// Opens the system file manager with the given tracks selected. Done here
/// rather than through the opener plugin's webview API, so the webview can only
/// ever point it at existing audio files.
#[tauri::command]
pub async fn show_in_file_manager(paths: Vec<String>) -> CmdResult<()> {
    blocking(move || {
        let files = paths
            .iter()
            .map(|p| resolve_audio_file(p))
            .collect::<CmdResult<Vec<_>>>()?;
        if files.is_empty() {
            return Err(AppError::invalid("no files to show"));
        }
        tauri_plugin_opener::reveal_items_in_dir(files).map_err(|e| AppError::io(e.to_string()))
    })
    .await
}

#[tauri::command]
pub fn take_opened_files(state: State<'_, PendingFiles>) -> CmdResult<Vec<String>> {
    let mut guard = state
        .0
        .lock()
        .map_err(|_| AppError::poisoned("pending files"))?;
    Ok(std::mem::take(&mut *guard))
}

// ---- playback ---------------------------------------------------------------

// Opening a file can take a while (Opus, WavPack, and APE are decoded whole), so
// it runs on the blocking pool without holding the player lock. `request` numbers
// come from the UI and increase; an older request never replaces a newer one.

/// Plays a file, optionally from a position or paused there. Resolves to the id
/// of the new source, or `null` when a newer request took over.
#[tauri::command]
pub async fn play<R: tauri::Runtime>(
    app: AppHandle<R>,
    path: String,
    request: u64,
    start_secs: Option<f64>,
    paused: Option<bool>,
) -> CmdResult<Option<u64>> {
    let start = start_position(start_secs)?;
    blocking(move || {
        let player = app.state::<Mutex<Player>>();
        let Some(loader) = lock_player(&player)?.begin_play(request) else {
            return Ok(None);
        };
        let loaded = resolve_audio_file(&path).and_then(|_| {
            loader
                .load(&path)
                .map_err(|e| classify(&path, e, decode_err))
        });
        let mut player = lock_player(&player)?;
        match loaded {
            Ok(loaded) => Ok(player.finish_play(request, loaded, start, paused.unwrap_or(false))),
            Err(e) if player.play_is_current(request) => Err(e),
            Err(_) => Ok(None),
        }
    })
    .await
}

fn start_position(secs: Option<f64>) -> CmdResult<Duration> {
    let secs = secs.unwrap_or(0.0);
    require_finite("start position", secs)?;
    Duration::try_from_secs_f64(secs.max(0.0))
        .map_err(|e| AppError::invalid(format!("start position: {e}")))
}

#[tauri::command]
pub fn pause(player: State<'_, Mutex<Player>>) -> CmdResult<()> {
    lock_player(&player)?.pause();
    Ok(())
}

/// Makes `path` (or nothing) follow the source `after` without a gap, replacing
/// what was queued there. Resolves to the id of the queued source, or `null`
/// when nothing was queued.
#[tauri::command]
pub async fn enqueue_next<R: tauri::Runtime>(
    app: AppHandle<R>,
    path: Option<String>,
    after: u64,
    request: u64,
) -> CmdResult<Option<u64>> {
    blocking(move || {
        let player = app.state::<Mutex<Player>>();
        let Some(loader) = lock_player(&player)?.begin_next(request) else {
            return Ok(None);
        };
        let loaded = path
            .map(|path| {
                resolve_audio_file(&path)?;
                loader
                    .load(&path)
                    .map_err(|e| classify(&path, e, decode_err))
            })
            .transpose();
        let mut player = lock_player(&player)?;
        match loaded {
            Ok(next) => Ok(player.finish_next(request, after, next)),
            Err(e) => {
                // Whatever was queued before is not wanted any more either.
                player.finish_next(request, after, None);
                Err(e)
            }
        }
    })
    .await
}

#[tauri::command]
pub fn resume(player: State<'_, Mutex<Player>>) -> CmdResult<()> {
    lock_player(&player)?.resume();
    Ok(())
}

#[tauri::command]
pub fn stop(player: State<'_, Mutex<Player>>, request: u64) -> CmdResult<()> {
    lock_player(&player)?.stop(request);
    Ok(())
}

#[tauri::command]
pub fn seek(player: State<'_, Mutex<Player>>, secs: f64) -> CmdResult<()> {
    require_finite("seek position", secs)?;
    lock_player(&player)?.seek(secs).map_err(AppError::decode)
}

#[tauri::command]
pub fn set_volume(player: State<'_, Mutex<Player>>, volume: f32) -> CmdResult<()> {
    require_finite("volume", volume as f64)?;
    lock_player(&player)?.set_volume(volume);
    Ok(())
}

#[tauri::command]
pub fn get_state(player: State<'_, Mutex<Player>>) -> CmdResult<PlayerState> {
    Ok(lock_player(&player)?.state())
}

#[tauri::command]
pub fn get_spectrum(player: State<'_, Mutex<Player>>) -> CmdResult<SpectrumFrame> {
    Ok(lock_player(&player)?.spectrum())
}

#[tauri::command]
pub fn set_eq(player: State<'_, Mutex<Player>>, gains: Vec<f32>, enabled: bool) -> CmdResult<()> {
    let arr = eq_gains(&gains)?;
    lock_player(&player)?.set_eq(arr, enabled);
    Ok(())
}

/// Validates and clamps EQ gains from the webview.
fn eq_gains(gains: &[f32]) -> CmdResult<[f32; crate::eq::EQ_BANDS]> {
    if gains.len() != crate::eq::EQ_BANDS {
        return Err(AppError::invalid(format!(
            "expected {} EQ bands, got {}",
            crate::eq::EQ_BANDS,
            gains.len()
        )));
    }
    let mut arr = [0.0f32; crate::eq::EQ_BANDS];
    for (slot, g) in arr.iter_mut().zip(gains) {
        require_finite("EQ gain", *g as f64)?;
        *slot = g.clamp(-12.0, 12.0);
    }
    Ok(arr)
}

#[tauri::command]
pub fn get_eq(player: State<'_, Mutex<Player>>) -> CmdResult<EqSettings> {
    let (gains, enabled) = lock_player(&player)?.eq();
    Ok(EqSettings { gains, enabled })
}

#[tauri::command]
pub fn set_replay_gain(
    player: State<'_, Mutex<Player>>,
    mode: String,
    preamp_db: f32,
) -> CmdResult<()> {
    let mode = ReplayGainMode::parse(&mode)
        .ok_or_else(|| AppError::invalid(format!("unknown replay gain mode: {mode}")))?;
    require_finite("pre-amp", preamp_db as f64)?;
    lock_player(&player)?.set_replay_gain(mode, preamp_db);
    Ok(())
}

#[tauri::command]
pub fn get_replay_gain(player: State<'_, Mutex<Player>>) -> CmdResult<ReplayGainSettings> {
    let (mode, preamp_db) = lock_player(&player)?.replay_gain();
    Ok(ReplayGainSettings {
        mode: mode.as_str().to_string(),
        preamp_db,
    })
}

#[tauri::command]
pub fn set_mode(state: State<'_, Mutex<MediaPlaybackMode>>, mode: String) -> CmdResult<()> {
    let mut guard = state.lock().map_err(|_| AppError::poisoned("mode"))?;
    *guard = MediaPlaybackMode::parse(&mode);
    Ok(())
}

// ---- key-value store --------------------------------------------------------

#[tauri::command]
pub fn store_get(
    store: State<'_, StoreState>,
    collection: String,
    key: String,
) -> CmdResult<Option<String>> {
    store.get(&collection, &key).map_err(AppError::store)
}

#[tauri::command]
pub fn store_set(
    store: State<'_, StoreState>,
    collection: String,
    key: String,
    value: String,
) -> CmdResult<()> {
    store
        .set(&collection, &key, &value)
        .map_err(AppError::store)
}

#[tauri::command]
pub fn store_keys(store: State<'_, StoreState>, collection: String) -> CmdResult<Vec<String>> {
    store.keys(&collection).map_err(AppError::store)
}

// ---- playlists --------------------------------------------------------------

#[tauri::command]
pub fn playlist_list(store: State<'_, StoreState>) -> CmdResult<Vec<PlaylistInfo>> {
    crate::playlist::list(&store)
}

#[tauri::command]
pub fn playlist_create(store: State<'_, StoreState>, name: String) -> CmdResult<PlaylistInfo> {
    crate::playlist::create(&store, &name)
}

#[tauri::command]
pub fn playlist_delete(store: State<'_, StoreState>, id: String) -> CmdResult<()> {
    crate::playlist::delete(&store, &id)
}

#[tauri::command]
pub fn playlist_rename(store: State<'_, StoreState>, id: String, name: String) -> CmdResult<()> {
    crate::playlist::rename(&store, &id, &name)
}

/// Resolves every entry's tags, so it runs off the main thread.
#[tauri::command]
pub async fn playlist_get<R: tauri::Runtime>(app: AppHandle<R>, id: String) -> CmdResult<Playlist> {
    blocking(move || {
        crate::playlist::get(
            &app.state::<StoreState>(),
            &app.state::<LibraryIndex>(),
            &id,
        )
    })
    .await
}

/// Creates a playlist from an M3U file.
#[tauri::command]
pub async fn playlist_import<R: tauri::Runtime>(
    app: AppHandle<R>,
    file: String,
) -> CmdResult<Imported> {
    blocking(move || crate::playlist::import(&app.state::<StoreState>(), &file)).await
}

/// Writes a playlist to an M3U file. Returns the path written.
#[tauri::command]
pub async fn playlist_export<R: tauri::Runtime>(
    app: AppHandle<R>,
    id: String,
    file: String,
) -> CmdResult<String> {
    blocking(move || {
        crate::playlist::export(
            &app.state::<StoreState>(),
            &app.state::<LibraryIndex>(),
            &id,
            &file,
        )
        .map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

/// Moves entries before `before` (or to the end), within the stored list.
#[tauri::command]
pub fn playlist_move_tracks(
    store: State<'_, StoreState>,
    id: String,
    paths: Vec<String>,
    before: Option<String>,
) -> CmdResult<()> {
    crate::playlist::move_tracks(&store, &id, &paths, before.as_deref())
}

/// Appends to the stored list (deduped). The UI never sends a whole list
/// back, because entries whose files are temporarily missing are hidden from it.
#[tauri::command]
pub fn playlist_add_tracks(
    store: State<'_, StoreState>,
    id: String,
    paths: Vec<String>,
) -> CmdResult<PlaylistInfo> {
    crate::playlist::add_tracks(&store, &id, paths)
}

/// Removes from the stored list, for the same reason as `playlist_add_tracks`.
#[tauri::command]
pub fn playlist_remove_tracks(
    store: State<'_, StoreState>,
    id: String,
    paths: Vec<String>,
) -> CmdResult<PlaylistInfo> {
    crate::playlist::remove_tracks(&store, &id, &paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;

    #[test]
    fn eq_gains_validates_length_and_clamps() {
        assert_eq!(
            eq_gains(&[0.0; 9]).unwrap_err().kind,
            ErrorKind::InvalidInput
        );
        let mut g = [0.0f32; 10];
        g[0] = 40.0;
        g[9] = -40.0;
        g[4] = 3.5;
        let out = eq_gains(&g).unwrap();
        assert_eq!(out[0], 12.0);
        assert_eq!(out[9], -12.0);
        assert_eq!(out[4], 3.5);
        g[1] = f32::NAN;
        assert_eq!(eq_gains(&g).unwrap_err().kind, ErrorKind::InvalidInput);
    }

    #[test]
    fn require_finite_rejects_nan_and_infinity() {
        assert!(require_finite("x", 1.0).is_ok());
        assert!(require_finite("x", f64::NAN).is_err());
        assert!(require_finite("x", f64::INFINITY).is_err());
    }

    #[test]
    fn classify_reports_vanished_files_as_not_found() {
        let gone = std::env::temp_dir().join("neutrino-definitely-missing.flac");
        let e = classify(gone.to_str().unwrap(), "parse".into(), decode_err);
        assert_eq!(e.kind, ErrorKind::NotFound);
        let here = std::env::temp_dir();
        let e = classify(here.to_str().unwrap(), "parse".into(), decode_err);
        assert_eq!(e.kind, ErrorKind::Decode);
        assert_eq!(e.message, "parse");
    }
}
