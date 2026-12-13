import type { Track } from '../types';

/** Library order: artist, then title, then path (all case-insensitive). */
export function sortTracks(list: Track[]): Track[] {
  return [...list].sort((a, b) => {
    const ak = (a.artist ?? '').toLowerCase();
    const bk = (b.artist ?? '').toLowerCase();
    if (ak !== bk) return ak.localeCompare(bk);
    const at = a.title.toLowerCase();
    const bt = b.title.toLowerCase();
    if (at !== bt) return at.localeCompare(bt);
    return a.path.localeCompare(b.path);
  });
}

/** Union by path (incoming wins), re-sorted. */
export function mergeTracks(existing: Track[], incoming: Track[]): Track[] {
  const map = new Map<string, Track>();
  for (const t of existing) map.set(t.path, t);
  for (const t of incoming) map.set(t.path, t);
  return sortTracks([...map.values()]);
}

/** True when `trackPath` lives inside `folder` (handles both / and \ separators). */
export function isUnderFolder(trackPath: string, folder: string): boolean {
  const f = folder.replace(/[\\/]+$/, '');
  if (!trackPath.startsWith(f)) return false;
  const c = trackPath[f.length];
  return c === '/' || c === '\\';
}

/** Case-insensitive substring search over title, artist, album, and file name. */
export function filterTracks(tracks: Track[], search: string): Track[] {
  const q = search.trim().toLowerCase();
  if (!q) return tracks;
  return tracks.filter((t) =>
    [t.title, t.artist, t.album, t.fileName].some((s) => (s ?? '').toLowerCase().includes(q)),
  );
}

/** Last path component of a folder, for display. */
export function folderLabel(folder: string): string {
  return folder.split(/[\\/]/).pop() || folder;
}
