import { useMemo, useState } from 'react';
import type { Track } from '../types';
import { filterGroups, groupAlbums, groupArtists, type BrowseMode } from '../lib/albums';
import { filterTracks } from '../lib/tracks';

/**
 * What the library shows: all tracks, a grid of albums or artists, or the
 * tracks of one of those.
 */
export function useBrowse(tracks: Track[], query: string, mode: BrowseMode) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  const groups = useMemo(
    () =>
      mode === 'albums' ? groupAlbums(tracks) : mode === 'artists' ? groupArtists(tracks) : [],
    [tracks, mode],
  );
  const shownGroups = useMemo(() => filterGroups(groups, query), [groups, query]);
  const shownTracks = useMemo(() => filterTracks(tracks, query), [tracks, query]);
  // Editing tags can make the open group disappear; the grid shows again.
  const openGroup = openKey === null ? null : (groups.find((g) => g.key === openKey) ?? null);

  return {
    openGroup,
    setOpenKey,
    /** The grid to show, or `null` to show tracks. */
    grid: mode !== 'tracks' && !openGroup ? shownGroups : null,
    tracks: openGroup ? openGroup.tracks : shownTracks,
  };
}
