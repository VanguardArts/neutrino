import { useEffect, useState } from 'react';
import type { Track, TrackMetadata } from '../types';
import { trackArtwork, trackMetadata } from '../tauri';
import { errorMessage } from '../lib/errors';

/** Browsing faster than this reads no files. */
const PAUSE_MS = 200;

export interface TrackDetailsData {
  path: string;
  meta: TrackMetadata | null;
  artwork: string | null;
  error: string | null;
}

/**
 * The tags, format, and artwork of `track`, or `null` until they are read.
 * Read again when the track object changes, as it does after a tag edit; the
 * previous values stay up meanwhile.
 */
export function useTrackDetails(track: Track | null): TrackDetailsData | null {
  const [data, setData] = useState<TrackDetailsData | null>(null);

  useEffect(() => {
    if (!track) return;
    const { path } = track;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const [meta, artwork] = await Promise.allSettled([trackMetadata(path), trackArtwork(path)]);
      if (cancelled) return;
      setData({
        path,
        meta: meta.status === 'fulfilled' ? meta.value : null,
        // A track without readable art just shows the placeholder.
        artwork: artwork.status === 'fulfilled' ? artwork.value : null,
        error: meta.status === 'rejected' ? errorMessage(meta.reason) : null,
      });
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [track]);

  return track && data?.path === track.path ? data : null;
}
