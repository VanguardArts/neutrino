import { useCallback, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { SLEEP_MINUTES } from '../hooks/useSleepTimer';
import { MoonIcon } from '../icons';
import { MenuList, MenuSurface, type MenuItem } from './ContextMenu';

export interface SleepButtonProps {
  minutesLeft: number | null;
  endOfTrack: boolean;
  onStart: (minutes: number) => void;
  onEndOfTrack: () => void;
  onCancel: () => void;
}

/** Opens the sleep timer menu, and shows the time left. */
export function SleepButton(props: SleepButtonProps) {
  const { minutesLeft, endOfTrack } = props;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setAt(null);
    ref.current?.focus({ preventScroll: true });
  }, []);

  const on = minutesLeft !== null || endOfTrack;
  const label =
    minutesLeft !== null
      ? `Sleep timer: pauses in ${minutesLeft} min`
      : endOfTrack
        ? 'Sleep timer: pauses after this track'
        : 'Sleep timer';
  const items: MenuItem[] = [
    ...SLEEP_MINUTES.map((m) => ({
      label: `Pause in ${m} minutes`,
      onSelect: () => props.onStart(m),
    })),
    { label: 'Pause after this track', onSelect: props.onEndOfTrack },
    ...(on ? [{ label: 'Turn off', separated: true, onSelect: props.onCancel }] : []),
  ];

  return (
    <>
      <Button
        ref={ref}
        variant={on ? 'secondary' : 'ghost'}
        size="icon"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.top });
        }}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
      >
        {minutesLeft !== null ? (
          <span className="text-xs tabular">{minutesLeft}m</span>
        ) : (
          <MoonIcon size={16} />
        )}
      </Button>
      {at && (
        <MenuSurface {...at} onClose={close}>
          {(anchor) => (
            <MenuList label="Sleep timer" items={items} anchor={anchor} onClose={close} />
          )}
        </MenuSurface>
      )}
    </>
  );
}
