import { Button } from '../ui/button';
import { cn } from '../lib/utils';
import { countTracks } from '../lib/drag';
import { formatTime } from '../lib/format';
import { BROWSE_MODES, type BrowseMode, type TrackGroup } from '../lib/albums';
import { Cover } from './Cover';
import { ChevronLeftIcon, PlayIcon } from '../icons';

/** Switches the library between tracks, albums, and artists. */
export function BrowseBar({
  mode,
  onMode,
}: {
  mode: BrowseMode;
  onMode: (mode: BrowseMode) => void;
}) {
  return (
    <div className="flex shrink-0 gap-1 border-b px-3 py-1.5">
      {BROWSE_MODES.map((m) => (
        <button
          key={m}
          onClick={() => onMode(m)}
          aria-pressed={mode === m}
          className={cn(
            'rounded px-2.5 py-1 text-xs capitalize transition-colors',
            mode === m
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {m}
        </button>
      ))}
    </div>
  );
}

/** The top of an album's or artist's page. */
export function GroupHeader({
  group,
  onBack,
  onPlay,
}: {
  group: TrackGroup;
  onBack: () => void;
  onPlay: () => void;
}) {
  const { tracks } = group;
  const length = tracks.reduce((sum, t) => sum + t.durationSecs, 0);
  const year = tracks.every((t) => t.year === tracks[0].year) ? tracks[0].year : null;
  const facts = [group.subtitle, year, countTracks(tracks.length), formatTime(length)];
  return (
    <div className="flex shrink-0 items-center gap-3 border-b px-3 py-3">
      <Button size="icon" variant="ghost" onClick={onBack} aria-label="Back" title="Back">
        <ChevronLeftIcon size={18} />
      </Button>
      <Cover path={tracks[0].path} className="h-16 w-16 shrink-0" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-medium">{group.title}</h2>
        <div className="truncate text-xs text-muted-foreground">
          {facts.filter(Boolean).join(' · ')}
        </div>
      </div>
      <Button size="sm" onClick={onPlay}>
        <PlayIcon size={13} /> Play
      </Button>
    </div>
  );
}
