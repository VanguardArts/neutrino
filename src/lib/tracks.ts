import type { Track } from '../types';

/** The columns the track list can be sorted by. */
export const SORT_KEYS = ['title', 'artist', 'album', 'duration'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface TrackSort {
  key: SortKey;
  descending: boolean;
}

export const DEFAULT_SORT: TrackSort = { key: 'artist', descending: false };

/** Validates a saved sort. */
export function restoreSort(saved: Partial<TrackSort> | null | undefined): TrackSort {
  return saved?.key && SORT_KEYS.includes(saved.key)
    ? { key: saved.key, descending: saved.descending === true }
    : DEFAULT_SORT;
}

/** The sort after clicking the header of `key`: a second click reverses it. */
export function toggleSort(current: TrackSort, key: SortKey): TrackSort {
  return { key, descending: current.key === key && !current.descending };
}

// Ignores case and accents, and puts "Track 2" before "Track 10".
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

type Compare = (a: Track, b: Track) => number;

function byText(get: (t: Track) => string | null | undefined): Compare {
  return (a, b) => collator.compare(get(a) ?? '', get(b) ?? '');
}

const byArtist = byText((t) => t.albumArtist ?? t.artist);
const byAlbum = byText((t) => t.album);
const byTitle = byText((t) => t.title);
/** Disc and track order. Untagged discs count as the first; untagged tracks come last. */
const byPlace: Compare = (a, b) =>
  (a.discNumber ?? 1) - (b.discNumber ?? 1) ||
  (a.trackNumber ?? Infinity) - (b.trackNumber ?? Infinity) ||
  0;
const byPath: Compare = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** The first comparison is the chosen one; the rest break ties. */
const COMPARE: Record<SortKey, Compare[]> = {
  title: [byTitle, byArtist, byAlbum],
  artist: [byArtist, byAlbum, byPlace, byTitle],
  album: [byAlbum, byArtist, byPlace, byTitle],
  duration: [(a, b) => a.durationSecs - b.durationSecs, byArtist, byTitle],
};

/** What must be known for a track to have a place in the order. */
const IS_KNOWN: Record<SortKey, (t: Track) => boolean> = {
  title: () => true,
  artist: (t) => Boolean(t.albumArtist ?? t.artist),
  album: (t) => Boolean(t.album),
  duration: () => true,
};

/**
 * Sorts by a column. Sorted by artist or album, the tracks of an album stay in
 * disc and track order, also when the sort is reversed. Tracks without an
 * artist or album come last.
 */
export function sortTracks(list: readonly Track[], sort: TrackSort = DEFAULT_SORT): Track[] {
  const [first, ...ties] = COMPARE[sort.key];
  const known = IS_KNOWN[sort.key];
  const sign = sort.descending ? -1 : 1;
  return [...list].sort((a, b) => {
    const missing = Number(!known(a)) - Number(!known(b));
    if (missing !== 0) return missing;
    const primary = sign * first(a, b);
    if (primary !== 0) return primary;
    for (const compare of ties) {
      const c = compare(a, b);
      if (c !== 0) return c;
    }
    return byPath(a, b);
  });
}

/** Union by path (incoming wins). */
export function mergeTracks(existing: readonly Track[], incoming: readonly Track[]): Track[] {
  const map = new Map<string, Track>();
  for (const t of existing) map.set(t.path, t);
  for (const t of incoming) map.set(t.path, t);
  return [...map.values()];
}

/** Moves the tracks with these paths, in list order, to before index `at`. */
export function moveTracks(
  list: readonly Track[],
  paths: ReadonlySet<string>,
  at: number,
): { list: Track[]; moved: Track[]; before: Track | null } {
  const before = list.slice(at).find((t) => !paths.has(t.path)) ?? null;
  const moved = list.filter((t) => paths.has(t.path));
  const rest = list.filter((t) => !paths.has(t.path));
  const i = before ? rest.indexOf(before) : rest.length;
  return { list: [...rest.slice(0, i), ...moved, ...rest.slice(i)], moved, before };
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
    [t.title, t.artist, t.album, t.albumArtist, t.fileName].some((s) =>
      (s ?? '').toLowerCase().includes(q),
    ),
  );
}

/** Last path component of a folder, for display. */
export function folderLabel(folder: string): string {
  return folder.split(/[\\/]/).pop() || folder;
}
