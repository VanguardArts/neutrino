import type { TagChanges } from './lib/tagChanges';
import { invoke } from '@tauri-apps/api/core';
import type {
  EditableTags,
  EqSettings,
  Playlist,
  PlaylistInfo,
  PlayerState,
  ReplayGainMode,
  ReplayGainSettings,
  SpectrumFrame,
  Track,
  TrackMetadata,
} from './types';

/** True when running inside the Tauri shell (vs. plain `vite dev` in a browser). */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function scanFolder(dir: string): Promise<Track[]> {
  return invoke<Track[]>('scan_folder', { dir });
}

export async function trackArtwork(path: string): Promise<string | null> {
  return invoke<string | null>('track_artwork', { path });
}

export async function trackMetadata(path: string): Promise<TrackMetadata> {
  return invoke<TrackMetadata>('track_metadata', { path });
}

export async function writeTrackMetadata(path: string, edits: EditableTags): Promise<void> {
  return invoke<void>('write_track_metadata', { path, edits });
}

export async function readTrack(path: string): Promise<Track> {
  return invoke<Track>('read_track', { path });
}

export async function takeOpenedFiles(): Promise<string[]> {
  return invoke<string[]>('take_opened_files');
}

/** The tracks found by the last scan of these folders, without reading them again. */
export async function cachedLibrary(dirs: string[]): Promise<Track[]> {
  return invoke<Track[]>('library_cached', { dirs });
}

/** A thumbnail of a track's embedded cover, as a `data:` URL. */
export async function trackCover(path: string): Promise<string | null> {
  return invoke<string | null>('track_cover', { path });
}

/** Changes only the given tags of a file. */
export async function updateTrackTags(path: string, changes: TagChanges): Promise<void> {
  return invoke<void>('update_track_tags', { path, changes });
}

/** Lyrics from an `.lrc` file next to the track, or from its tags. */
export async function trackLyrics(path: string): Promise<string | null> {
  return invoke<string | null>('track_lyrics', { path });
}

/** Creates a playlist from an M3U file. `missing` entries were left out. */
export async function importPlaylist(
  file: string,
): Promise<{ playlist: PlaylistInfo; missing: number }> {
  return invoke('playlist_import', { file });
}

/** Writes a playlist to an M3U file. Resolves to the path written. */
export async function exportPlaylist(id: string, file: string): Promise<string> {
  return invoke<string>('playlist_export', { id, file });
}

/** Reads several tracks, in order, leaving out files that no longer exist. */
export async function readTracks(paths: string[]): Promise<Track[]> {
  return invoke<Track[]>('read_tracks', { paths });
}

/**
 * Plays a file. Resolves to the id of its source, or `null` when a request with
 * a higher number took over.
 */
export async function play(
  path: string,
  request: number,
  startSecs = 0,
  paused = false,
): Promise<number | null> {
  return invoke<number | null>('play', { path, request, startSecs, paused });
}

export async function pause(): Promise<void> {
  return invoke<void>('pause');
}

/** Makes `path` (or nothing) follow the source `after` without a gap. */
export async function enqueueNext(
  path: string | null,
  after: number,
  request: number,
): Promise<number | null> {
  return invoke<number | null>('enqueue_next', { path, after, request });
}

export async function resume(): Promise<void> {
  return invoke<void>('resume');
}

export async function stop(request: number): Promise<void> {
  return invoke<void>('stop', { request });
}

export async function seek(secs: number): Promise<void> {
  return invoke<void>('seek', { secs });
}

export async function setVolume(volume: number): Promise<void> {
  return invoke<void>('set_volume', { volume });
}

export async function getState(): Promise<PlayerState> {
  return invoke<PlayerState>('get_state');
}

export async function getSpectrum(): Promise<SpectrumFrame> {
  return invoke<SpectrumFrame>('get_spectrum');
}

export async function setEq(gains: number[], enabled: boolean): Promise<void> {
  return invoke<void>('set_eq', { gains, enabled });
}

export async function getEq(): Promise<EqSettings> {
  return invoke<EqSettings>('get_eq');
}

export async function setReplayGain(mode: ReplayGainMode, preampDb: number): Promise<void> {
  return invoke<void>('set_replay_gain', { mode, preampDb });
}

export async function setMode(mode: string): Promise<void> {
  return invoke<void>('set_mode', { mode });
}

export async function getReplayGain(): Promise<ReplayGainSettings> {
  return invoke<ReplayGainSettings>('get_replay_gain');
}

export async function storeGet(collection: string, key: string): Promise<string | null> {
  return invoke<string | null>('store_get', { collection, key });
}

export async function storeSet(collection: string, key: string, value: string): Promise<void> {
  return invoke<void>('store_set', { collection, key, value });
}

export async function listPlaylists(): Promise<PlaylistInfo[]> {
  return invoke<PlaylistInfo[]>('playlist_list');
}

export async function createPlaylist(name: string): Promise<PlaylistInfo> {
  return invoke<PlaylistInfo>('playlist_create', { name });
}

export async function deletePlaylist(id: string): Promise<void> {
  return invoke<void>('playlist_delete', { id });
}

export async function renamePlaylist(id: string, name: string): Promise<void> {
  return invoke<void>('playlist_rename', { id, name });
}

export async function getPlaylist(id: string): Promise<Playlist> {
  return invoke<Playlist>('playlist_get', { id });
}

/** Appends to the playlist's stored list (deduped); keeps entries whose files are missing. */
export async function addPlaylistTracks(id: string, paths: string[]): Promise<PlaylistInfo> {
  return invoke<PlaylistInfo>('playlist_add_tracks', { id, paths });
}

/** Removes paths from the stored list; keeps entries whose files are missing. */
export async function removePlaylistTracks(id: string, paths: string[]): Promise<PlaylistInfo> {
  return invoke<PlaylistInfo>('playlist_remove_tracks', { id, paths });
}

/** Opens the system file manager with the given tracks selected. */
export async function showInFileManager(paths: string[]): Promise<void> {
  return invoke<void>('show_in_file_manager', { paths });
}

/** Moves tracks to just before the track `before`, or to the end. */
export async function movePlaylistTracks(
  id: string,
  paths: string[],
  before: string | null,
): Promise<void> {
  return invoke<void>('playlist_move_tracks', { id, paths, before });
}
