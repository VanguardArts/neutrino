import type { EditableTags, Track } from '../types';

/** The tags that make sense to change on several tracks at once. */
export type BatchField = Exclude<keyof EditableTags, 'title' | 'track' | 'comment'>;
export type TagChanges = Partial<EditableTags>;

const READ: Partial<Record<BatchField, (t: Track) => string | number | null | undefined>> = {
  artist: (t) => t.artist,
  albumArtist: (t) => t.albumArtist,
  album: (t) => t.album,
  genre: (t) => t.genre,
  year: (t) => t.year,
  disc: (t) => t.discNumber,
};

/** The value all tracks have in a field, or `null` if they differ or it is not known. */
export function commonValue(tracks: readonly Track[], field: BatchField): string | null {
  const read = READ[field];
  if (!read || tracks.length === 0) return null;
  const first = String(read(tracks[0]) ?? '');
  return tracks.every((t) => String(read(t) ?? '') === first) ? first : null;
}

/** What is wrong with the values, or `null`. The backend skips bad numbers silently. */
export function invalidChange(changes: TagChanges): string | null {
  const year = changes.year?.trim();
  if (year && !/^\d{1,4}$/.test(year)) return 'The year must be a number, such as 2024.';
  const disc = changes.disc?.trim();
  if (disc && !/^\d{1,4}(\s*\/\s*\d{1,4})?$/.test(disc)) return 'The disc must be like 1 or 1/2.';
  return null;
}
