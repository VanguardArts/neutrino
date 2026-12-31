import { useCallback, useEffect, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { Playlist, PlaylistInfo } from '../types';
import { AUDIO_EXTENSIONS } from '../lib/constants';
import { addedMessage, countTracks } from '../lib/drag';
import { moveTracks } from '../lib/tracks';
import {
  addPlaylistTracks,
  createPlaylist,
  deletePlaylist,
  exportPlaylist,
  getPlaylist,
  importPlaylist,
  isTauri,
  listPlaylists,
  movePlaylistTracks,
  removePlaylistTracks,
  renamePlaylist,
  scanFolder,
} from '../tauri';
import type { ErrorReporter } from './usePlayback';

/** Named playlists: the list, the open one, and add/remove operations. */
export function usePlaylists(reportError: ErrorReporter, notify: (message: string) => void) {
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<Playlist | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    listPlaylists()
      .then(setPlaylists)
      .catch((e) => reportError('Could not load playlists', e));
  }, [reportError]);

  const refreshPlaylists = useCallback(async () => {
    try {
      setPlaylists(await listPlaylists());
    } catch (e) {
      reportError('Could not load playlists', e);
    }
  }, [reportError]);

  const openPlaylist = useCallback(
    async (id: string) => {
      try {
        const pl = await getPlaylist(id);
        setActivePlaylistId(id);
        setActivePlaylist(pl);
      } catch (e) {
        reportError('Could not open the playlist', e);
      }
    },
    [reportError],
  );

  /** Re-reads the open playlist's tracks, after a tag edit. */
  const reloadOpenPlaylist = useCallback(async () => {
    if (!activePlaylistId) return;
    try {
      const updated = await getPlaylist(activePlaylistId);
      setActivePlaylist((open) => (open?.id === updated.id ? updated : open));
    } catch (e) {
      reportError('Could not reload the playlist', e);
    }
  }, [activePlaylistId, reportError]);

  const closePlaylist = useCallback(() => {
    setActivePlaylistId(null);
    setActivePlaylist(null);
  }, []);

  /** Creates and opens a playlist. Resolves `true` on success. */
  const create = async (name: string): Promise<boolean> => {
    try {
      const info = await createPlaylist(name);
      await refreshPlaylists();
      await openPlaylist(info.id);
      return true;
    } catch (e) {
      reportError('Could not create the playlist', e);
      return false;
    }
  };

  const remove = async (id: string) => {
    try {
      await deletePlaylist(id);
      if (activePlaylistId === id) closePlaylist();
      await refreshPlaylists();
    } catch (e) {
      reportError('Could not delete the playlist', e);
    }
  };

  // Append track paths to the active playlist. The backend appends to the
  // *stored* list, so entries hidden because their file is missing (an
  // unmounted drive) are not dropped, which rebuilding the list here did.
  const appendToPlaylist = async (paths: string[]) => {
    if (!activePlaylist) return;
    try {
      await addPlaylistTracks(activePlaylist.id, paths);
      await openPlaylist(activePlaylist.id);
      await refreshPlaylists();
    } catch (e) {
      reportError('Could not add to the playlist', e);
    }
  };

  /** Adds tracks to any playlist without leaving the current view. */
  const addTracksTo = async (id: string, paths: string[]) => {
    try {
      const before = (await listPlaylists()).find((p) => p.id === id)?.trackCount ?? 0;
      const info = await addPlaylistTracks(id, paths);
      notify(addedMessage(info.name, paths.length, info.trackCount - before));
      if (id === activePlaylistId) {
        const updated = await getPlaylist(id);
        // Another view may have been opened in the meantime.
        setActivePlaylist((open) => (open?.id === id ? updated : open));
      }
    } catch (e) {
      reportError('Could not add to the playlist', e);
    }
    await refreshPlaylists();
  };

  /** Removes tracks from the open playlist. The files stay where they are. */
  const removeTracks = async (paths: string[]) => {
    if (!activePlaylist) return;
    const { id, name } = activePlaylist;
    try {
      await removePlaylistTracks(id, paths);
      const gone = new Set(paths);
      setActivePlaylist((open) =>
        open?.id === id ? { ...open, tracks: open.tracks.filter((t) => !gone.has(t.path)) } : open,
      );
      notify(`Removed ${countTracks(paths.length)} from ${name}`);
    } catch (e) {
      reportError('Could not remove from the playlist', e);
    }
    await refreshPlaylists();
  };

  /** Moves tracks of the open playlist to before row `index`. */
  const reorder = async (paths: string[], index: number) => {
    if (!activePlaylist) return;
    const { id, tracks } = activePlaylist;
    const { list, moved, before } = moveTracks(tracks, new Set(paths), index);
    if (list.every((t, i) => t === tracks[i])) return;
    // Shown at once, so the row does not jump back while it is saved.
    setActivePlaylist((open) => (open?.id === id ? { ...open, tracks: list } : open));
    try {
      await movePlaylistTracks(
        id,
        moved.map((t) => t.path),
        before?.path ?? null,
      );
    } catch (e) {
      reportError('Could not reorder the playlist', e);
      await reloadOpenPlaylist();
    }
  };

  const rename = async (id: string, name: string) => {
    try {
      await renamePlaylist(id, name);
      setActivePlaylist((open) => (open?.id === id ? { ...open, name } : open));
    } catch (e) {
      reportError('Could not rename the playlist', e);
    }
    await refreshPlaylists();
  };

  /**
   * Creates a playlist containing `paths` without leaving the current view.
   * Resolves `true` once the playlist exists, even if adding to it failed
   * (which is reported), so that retrying does not create a second one.
   */
  const createWithTracks = async (name: string, paths: string[]): Promise<boolean> => {
    try {
      const info = await createPlaylist(name);
      await addTracksTo(info.id, paths);
      return true;
    } catch (e) {
      reportError('Could not create the playlist', e);
      return false;
    }
  };

  const addFiles = async () => {
    if (!isTauri || !activePlaylist) return;
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: 'Add tracks to playlist',
        filters: [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }],
      });
      const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (paths.length) await appendToPlaylist(paths);
    } catch (e) {
      reportError('Could not add files', e);
    }
  };

  const addFolder = async () => {
    if (!isTauri || !activePlaylist) return;
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: 'Add a folder to playlist',
      });
      if (typeof picked === 'string' && picked) {
        const found = await scanFolder(picked);
        await appendToPlaylist(found.map((t) => t.path));
      }
    } catch (e) {
      reportError('Could not add the folder', e);
    }
  };

  /** Creates a playlist from an M3U file and opens it. */
  const importFile = async () => {
    if (!isTauri) return;
    try {
      const picked = await open({
        multiple: false,
        directory: false,
        title: 'Import a playlist',
        filters: [{ name: 'M3U playlist', extensions: ['m3u8', 'm3u'] }],
      });
      if (typeof picked !== 'string') return;
      const { playlist, missing } = await importPlaylist(picked);
      await refreshPlaylists();
      await openPlaylist(playlist.id);
      notify(
        `Imported ${playlist.name}: ${countTracks(playlist.trackCount)}` +
          (missing > 0 ? `, ${missing} not found` : ''),
      );
    } catch (e) {
      reportError('Could not import the playlist', e);
    }
  };

  /** Saves the open playlist as an M3U file. */
  const exportFile = async () => {
    if (!isTauri || !activePlaylist) return;
    try {
      const file = await save({
        title: 'Export the playlist',
        // Without characters that file names cannot have.
        defaultPath: `${activePlaylist.name.replace(/[\\/:*?"<>|]/g, '-')}.m3u8`,
        filters: [{ name: 'M3U playlist', extensions: ['m3u8', 'm3u'] }],
      });
      if (!file) return;
      const written = await exportPlaylist(activePlaylist.id, file);
      notify(`Exported to ${written}`);
    } catch (e) {
      reportError('Could not export the playlist', e);
    }
  };

  return {
    playlists,
    activePlaylistId,
    activePlaylist,
    openPlaylist,
    closePlaylist,
    reloadOpenPlaylist,
    create,
    createWithTracks,
    addTracksTo,
    removeTracks,
    reorder,
    rename,
    remove,
    addFiles,
    addFolder,
    importFile,
    exportFile,
  };
}
