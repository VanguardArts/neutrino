import { cn } from '../lib/utils';
import type { PaneId, PaneToggles } from '../lib/panes';
import { DiscIcon, InfoIcon } from '../icons';

const PANES = [
  { id: 'nowPlaying', label: 'Now playing', Icon: DiscIcon },
  { id: 'details', label: 'Track details', Icon: InfoIcon },
] as const;

/** Header buttons that show and hide the right panel's two panes. */
export function PaneButtons({
  visible,
  onToggle,
}: {
  visible: PaneToggles;
  onToggle: (id: PaneId, on: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {PANES.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onToggle(id, !visible[id])}
          aria-pressed={visible[id]}
          aria-label={label}
          title={`${visible[id] ? 'Hide' : 'Show'} ${label}`}
          className={cn(
            'rounded-md p-1.5 hover:bg-secondary',
            visible[id] ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon size={16} />
        </button>
      ))}
    </div>
  );
}
