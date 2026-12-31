import { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import type { Track } from '../types';
import { mergeTracks } from '../lib/tracks';
import { cachedLibrary, isTauri, readTrack, readTracks, scanFolder } from '../tauri';
import type { ErrorReporter } from './usePlayback';

/**
 * The music library: the configured folders (rescanned whenever they change),
 * files opened from outside the app, the folder being browsed, and search.
 */
export function useLibrary(reportError: ErrorReporter) {
  const [tracks, setTracksState] = useState<Track[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  // The folder currently being browsed (null = show the whole library).
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');

  const tracksRef = useRef(tracks);
  // Files opened externally are remembered separately so a re-scan of the
  // library folders never drops them.
  const openedTracksRef = useRef<Track[]>([]);

  const setTracks = useCallback((list: Track[]) => {
    tracksRef.current = list;
    setTracksState(list);
  }, []);

  // Rescan every folder whenever the folder list changes.
  useEffect(() => {
    if (!isTauri) return;
    if (folders.length === 0) {
      // Removing the last folder must drop its tracks too (only externally
      // opened files remain).
      setTracks(openedTracksRef.current);
      setScanning(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setScanning(true);
      // First what the last scan found, then whatever has changed since.
      try {
        const known = await cachedLibrary(folders);
        if (!cancelled && known.length > 0) {
          setTracks(mergeTracks(known, openedTracksRef.current));
        }
      } catch (e) {
        console.warn('[neutrino] could not read the library index:', e);
      }
      let merged: Track[] = [];
      for (const folder of folders) {
        try {
          merged = mergeTracks(merged, await scanFolder(folder));
        } catch (e) {
          reportError(`Could not scan ${folder}`, e);
        }
      }
      // Keep externally-opened files even when they live outside a library folder.
      merged = mergeTracks(merged, openedTracksRef.current);
      if (cancelled) return;
      setTracks(merged);
      setScanning(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [folders, reportError, setTracks]);

  const addFolder = async () => {
    if (!isTauri) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Add a music folder',
      });
      if (typeof selected === 'string' && selected) {
        setFolders((prev) => (prev.includes(selected) ? prev : [...prev, selected]));
      }
    } catch (e) {
      reportError('Could not open the folder picker', e);
    }
  };

  const removeFolder = (folder: string) => {
    setFolders((prev) => prev.filter((f) => f !== folder));
    setActiveFolder((cur) => (cur === folder ? null : cur));
  };

  /**
   * Reads opened files' tags and merges them into the library. Returns the
   * loaded tracks (in input order) and the new library list.
   */
  const addOpenedFiles = useCallback(
    async (paths: string[]) => {
      const loaded: Track[] = [];
      for (const p of paths) {
        try {
          loaded.push(await readTrack(p));
        } catch (e) {
          reportError(`Could not open ${p}`, e);
        }
      }
      if (loaded.length === 0) return { loaded, list: tracksRef.current };
      openedTracksRef.current = mergeTracks(openedTracksRef.current, loaded);
      const list = mergeTracks(tracksRef.current, loaded);
      setTracks(list);
      return { loaded, list };
    },
    [reportError, setTracks],
  );

  /** Re-reads the tags of edited tracks and updates them in place. */
  const refreshTracks = useCallback(
    async (paths: string[]) => {
      try {
        const updated = new Map((await readTracks(paths)).map((t) => [t.path, t]));
        const update = (t: Track) => updated.get(t.path) ?? t;
        openedTracksRef.current = openedTracksRef.current.map(update);
        setTracks(tracksRef.current.map(update));
      } catch (e) {
        reportError('Could not re-read the edited tags', e);
      }
    },
    [reportError, setTracks],
  );

  return {
    tracks,
    folders,
    setFolders,
    activeFolder,
    setActiveFolder,
    scanning,
    search,
    setSearch,
    addFolder,
    removeFolder,
    addOpenedFiles,
    refreshTracks,
  };
}
