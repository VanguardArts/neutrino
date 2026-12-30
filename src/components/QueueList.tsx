import type { ReactNode } from 'react';
import { Empty } from '../ui/empty';
import { formatTime } from '../lib/format';
import { upcoming, type PlayQueue } from '../lib/queue';
import type { Track } from '../types';
import { QueueIcon, XIcon } from '../icons';

/** How much of a long list to show. */
const SHOWN = 50;

export interface QueueListProps {
  queue: PlayQueue;
  /** Library tracks by path, for tags edited since they were queued. */
  latest: ReadonlyMap<string, Track>;
  onPlayQueued: (i: number) => void;
  onPlayUpcoming: (i: number) => void;
  onRemove: (i: number) => void;
  onClear: () => void;
}

/** What plays next: tracks queued by hand, then the rest of the list. */
export function QueueList(props: QueueListProps) {
  const { queue, latest } = props;
  const { upNext } = queue;
  const { tracks, total } = upcoming(queue, SHOWN);
  const show = (t: Track) => latest.get(t.path) ?? t;

  if (upNext.length === 0 && total === 0) {
    return (
      <Empty
        className="p-2"
        icon={<QueueIcon size={22} />}
        description="Nothing is up next. Right-click a track to queue it."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {upNext.length > 0 && (
        <Section
          title="Queued"
          action={
            <button
              onClick={props.onClear}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          }
        >
          {upNext.map((track, i) => (
            <QueueRow
              // The same track can be queued more than once.
              key={`${i}:${track.path}`}
              track={show(track)}
              onPlay={() => props.onPlayQueued(i)}
              onRemove={() => props.onRemove(i)}
            />
          ))}
        </Section>
      )}
      {total > 0 && (
        <Section title="Up next">
          {tracks.map((track, i) => (
            <QueueRow
              key={`${i}:${track.path}`}
              track={show(track)}
              onPlay={() => props.onPlayUpcoming(i)}
            />
          ))}
          {total > tracks.length && (
            <div className="px-1 pt-1 text-xs text-muted-foreground">
              and {(total - tracks.length).toLocaleString()} more
            </div>
          )}
        </Section>
      )}
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between pb-1">
        <span className="text-xs text-muted-foreground">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function QueueRow({
  track,
  onPlay,
  onRemove,
}: {
  track: Track;
  onPlay: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="group -mx-1 flex items-center gap-2 rounded-md px-1 hover:bg-secondary">
      <button
        onDoubleClick={onPlay}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          onPlay();
        }}
        title="Double-click to play"
        className="min-w-0 flex-1 py-1 text-left"
      >
        <span className="block truncate text-xs">{track.title}</span>
        <span className="block truncate text-[0.65rem] text-muted-foreground">
          {track.artist ?? 'Unknown artist'}
        </span>
      </button>
      <span className="text-[0.65rem] tabular text-muted-foreground">
        {formatTime(track.durationSecs)}
      </span>
      {onRemove && (
        <button
          onClick={onRemove}
          className="text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={`Remove ${track.title} from the queue`}
          title="Remove from the queue"
        >
          <XIcon size={12} />
        </button>
      )}
    </div>
  );
}
