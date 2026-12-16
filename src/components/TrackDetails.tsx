import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { countTracks } from '../lib/drag';
import { formatBitrate, formatBytes, formatRate, formatTime } from '../lib/format';
import { useTrackDetails } from '../hooks/useTrackDetails';
import type { Track, TrackMetadata } from '../types';
import { InfoIcon, MusicNoteIcon, PlayIcon, TagIcon, XIcon } from '../icons';

interface TrackDetailsProps {
  /** The selected tracks, in list order. */
  tracks: Track[];
  onPlay: (track: Track) => void;
  onEditTags: (track: Track) => void;
  onClose: () => void;
}

/** What is selected in the track list. Never affects playback by itself. */
export function TrackDetails({ tracks, onPlay, onEditTags, onClose }: TrackDetailsProps) {
  return (
    <section aria-label="Track details" className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-2">
        <div className="caption flex-1">Selected track</div>
        <button
          onClick={onClose}
          className="rounded p-1 text-muted-foreground hover:text-foreground"
          aria-label="Hide track details"
          title="Hide track details"
        >
          <XIcon size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        {tracks.length === 1 ? (
          <OneTrack track={tracks[0]} onPlay={onPlay} onEditTags={onEditTags} />
        ) : tracks.length > 1 ? (
          <Empty
            className="p-2"
            title={`${countTracks(tracks.length)} selected`}
            description={`Total ${formatTime(tracks.reduce((sum, t) => sum + t.durationSecs, 0))}`}
          />
        ) : (
          <Empty
            className="p-2"
            icon={<InfoIcon size={22} />}
            description="Select a track to see its details."
          />
        )}
      </div>
    </section>
  );
}

function OneTrack({
  track,
  onPlay,
  onEditTags,
}: {
  track: Track;
  onPlay: (track: Track) => void;
  onEditTags: (track: Track) => void;
}) {
  const data = useTrackDetails(track);
  const tags = data?.meta?.editable;

  // What the library already knows is shown at once; the rest follows.
  const rows: [string, string | null | undefined][] = [
    ['Album', track.album],
    ['Album artist', tags?.albumArtist],
    ['Genre', track.genre],
    ['Year', track.year?.toString()],
    ['Track', tags?.track || track.trackNumber?.toString()],
    ['Disc', tags?.disc],
    ['Composer', tags?.composer],
    ['Comment', tags?.comment],
    ['Length', formatTime(track.durationSecs)],
    ['Format', data?.meta && formatSummary(data.meta)],
    ['Bit rate', data?.meta?.bitRate ? formatBitrate(data.meta.bitRate) : null],
    ['Size', data?.meta && formatBytes(data.meta.fileSizeBytes)],
  ];

  return (
    <>
      <div className="flex items-center gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-secondary">
          {data?.artwork ? (
            <img src={data.artwork} alt="" className="h-full w-full object-cover" />
          ) : (
            <MusicNoteIcon size={20} className="text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium" title={track.title}>
            {track.title}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {track.artist ?? 'Unknown artist'}
          </div>
        </div>
      </div>

      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => onPlay(track)}>
          <PlayIcon size={13} />
          Play
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onEditTags(track)}>
          <TagIcon size={14} />
          Edit tags
        </Button>
      </div>

      {data?.error && (
        <p className="mt-2 text-xs text-muted-foreground">
          Could not read the file&apos;s details: {data.error}
        </p>
      )}

      <dl className="mt-2 flex flex-col gap-1 text-xs">
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label} className="flex gap-2">
                <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 flex-1 select-text break-words">{value}</dd>
              </div>
            ),
        )}
        <div>
          <dt className="text-muted-foreground">Path</dt>
          <dd className="select-text break-all">{track.path}</dd>
        </div>
      </dl>
    </>
  );
}

/** "FLAC, 44.1 kHz, 16-bit, stereo" */
function formatSummary(meta: TrackMetadata): string {
  const { channels } = meta;
  return [
    meta.format,
    meta.sampleRate && formatRate(meta.sampleRate),
    meta.bitDepth && `${meta.bitDepth}-bit`,
    channels && (channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels} channels`),
  ]
    .filter(Boolean)
    .join(', ');
}
