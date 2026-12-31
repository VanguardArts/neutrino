import type { Track } from '../types';
import { filterTracks, sortTracks } from './tracks';

/** How the library is shown. */
export const BROWSE_MODES = ['tracks', 'albums', 'artists'] as const;
export type BrowseMode = (typeof BROWSE_MODES)[number];

export function restoreBrowseMode(saved: unknown): BrowseMode {
  return BROWSE_MODES.find((m) => m === saved) ?? 'tracks';
}

/** An album or an artist: tracks shown as one tile, and as a page of their own. */
export interface TrackGroup {
  key: string;
  title: string;
  subtitle: string;
  /** In playing order. */
  tracks: Track[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const fold = (s: string) => s.trim().toLocaleLowerCase();
const separator = '\u0000';

/**
 * The folder an album's files share. Discs kept in folders such as "CD 2" or
 * "Disc 1" belong to the folder above.
 */
export function albumFolder(path: string): string {
  const parts = path.split(/[\\/]/).slice(0, -1);
  if (parts.length > 1 && /^(cd|dis[ck])[\s._-]*\d+\b/i.test(parts[parts.length - 1])) parts.pop();
  return parts.join('/');
}

function collect(tracks: readonly Track[], keyOf: (t: Track) => string): Map<string, Track[]> {
  const groups = new Map<string, Track[]>();
  for (const t of tracks) {
    const key = keyOf(t);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  return groups;
}

/** The value all tracks share, ignoring case, or `null`. */
function shared(tracks: readonly Track[], get: (t: Track) => string | null | undefined) {
  const first = get(tracks[0]);
  if (!first) return null;
  return tracks.every((t) => fold(get(t) ?? '') === fold(first)) ? first : null;
}

/** By title, with the untitled group (key '') last. */
function byTitle(a: TrackGroup, b: TrackGroup) {
  return (
    Number(a.key === '') - Number(b.key === '') ||
    collator.compare(a.title, b.title) ||
    collator.compare(a.subtitle, b.subtitle)
  );
}

/**
 * Albums by title. Two albums of the same name are told apart by their album
 * artist or, without that tag, by the folder they are in.
 */
export function groupAlbums(tracks: readonly Track[]): TrackGroup[] {
  const groups = collect(tracks, (t) => {
    if (!t.album?.trim()) return '';
    const owner = t.albumArtist?.trim() ? fold(t.albumArtist) : albumFolder(t.path);
    return [fold(t.album), owner].join(separator);
  });
  return [...groups]
    .map(([key, list]) => {
      const ordered = sortTracks(list, { key: 'album', descending: false });
      const artist = shared(ordered, (t) => t.albumArtist) ?? shared(ordered, (t) => t.artist);
      const known = ordered.some((t) => t.artist);
      return {
        key,
        title: key === '' ? 'No album' : ordered[0].album!.trim(),
        subtitle: artist ?? (known ? 'Various artists' : 'Unknown artist'),
        tracks: ordered,
      };
    })
    .sort(byTitle);
}

/** Artists by name, using the album artist where there is one. */
export function groupArtists(tracks: readonly Track[]): TrackGroup[] {
  const nameOf = (t: Track) => t.albumArtist?.trim() || t.artist?.trim() || '';
  return [...collect(tracks, (t) => fold(nameOf(t)))]
    .map(([key, list]) => {
      const ordered = sortTracks(list);
      const albums = new Set(ordered.filter((t) => t.album?.trim()).map((t) => fold(t.album!)));
      return {
        key,
        title: key === '' ? 'Unknown artist' : nameOf(ordered[0]),
        subtitle: albums.size > 0 ? `${albums.size} ${albums.size === 1 ? 'album' : 'albums'}` : '',
        tracks: ordered,
      };
    })
    .sort(byTitle);
}

/** Groups with at least one track that matches the search. */
export function filterGroups(groups: TrackGroup[], query: string): TrackGroup[] {
  if (!query.trim()) return groups;
  return groups.filter((g) => filterTracks(g.tracks, query).length > 0);
}
