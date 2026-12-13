import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import type { Playlist, PlaylistInfo } from '../types';
import { AUDIO_EXTENSIONS } from '../lib/constants';
import {
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  isTauri,
  listPlaylists,
  scanFolder,
  setPlaylistTracks,
} from '../tauri';
import type { ErrorReporter } from './usePlayback';

/** Named playlists: the list, the open one, and add/remove operations. */
export function usePlaylists(reportError: ErrorReporter) {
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

  // Append track paths to the active playlist (deduped, order preserved).
  const appendToPlaylist = async (paths: string[]) => {
    if (!activePlaylist) return;
    const existing = new Set(activePlaylist.tracks.map((t) => t.path));
    const merged = activePlaylist.tracks.map((t) => t.path);
    for (const p of paths) if (!existing.has(p)) merged.push(p);
    try {
      await setPlaylistTracks(activePlaylist.id, merged);
      await openPlaylist(activePlaylist.id);
    } catch (e) {
      reportError('Could not add to the playlist', e);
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

  return {
    playlists,
    activePlaylistId,
    activePlaylist,
    openPlaylist,
    closePlaylist,
    create,
    remove,
    addFiles,
    addFolder,
  };
}
