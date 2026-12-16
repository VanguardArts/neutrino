import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button } from '../ui/button';
import { countTracks } from '../lib/drag';
import { isTextEntry } from '../lib/keyboard';
import type { PlaylistInfo } from '../types';
import { ListMusicIcon, PlusIcon } from '../icons';

interface AddToPlaylistMenuProps {
  /** Where it was opened, in viewport pixels. */
  x: number;
  y: number;
  trackCount: number;
  playlists: PlaylistInfo[];
  onAdd: (playlistId: string) => void;
  /** Resolves `true` when the playlist was created (the menu then closes). */
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}

const MARGIN = 8;
const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-secondary focus:bg-secondary focus:outline-none';

/**
 * The track list's context menu: add to a playlist, or to a new one named
 * right in the menu. Arrow keys move, Enter or Space picks, Escape closes.
 */
export function AddToPlaylistMenu(props: AddToPlaylistMenuProps) {
  const { x, y, trackCount, playlists, onAdd, onCreate, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');

  // Keep the menu inside the window, and focus its first item.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN))}px`;
    el.style.top = `${Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN))}px`;
    if (!naming) el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [x, y, naming]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed && (await onCreate(trimmed))) onClose();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Keep Space and the arrows away from the global playback shortcuts.
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    }
    if (isTextEntry(e.target as HTMLElement)) return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'ArrowDown'
        ? (i + 1) % items.length
        : e.key === 'ArrowUp'
          ? (i - 1 + items.length) % items.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    items[next]?.focus();
  };

  const title = trackCount === 1 ? 'Add to playlist' : `Add ${countTracks(trackCount)} to playlist`;

  return (
    <div
      ref={ref}
      role={naming ? 'dialog' : 'menu'}
      aria-label={title}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 flex max-h-80 w-56 flex-col rounded-lg border bg-popover p-1 text-foreground shadow-lg"
      style={{ left: x, top: y }}
    >
      <div className="caption px-2 py-1.5">{title}</div>
      {naming ? (
        <div className="flex items-center gap-1 p-1">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
            }}
            placeholder="Playlist name…"
            aria-label="Playlist name"
            className="h-7 w-full rounded-md border border-input bg-card px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
          />
          <Button size="sm" onClick={() => void submit()}>
            Create
          </Button>
        </div>
      ) : (
        <>
          {playlists.length > 0 && (
            <div role="none" className="min-h-0 overflow-y-auto border-b pb-1">
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={ITEM}
                  onClick={() => {
                    onAdd(pl.id);
                    onClose();
                  }}
                >
                  <ListMusicIcon size={13} className="shrink-0 text-muted-foreground" />
                  <span className="truncate">{pl.name}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={ITEM}
            onClick={() => setNaming(true)}
          >
            <PlusIcon size={13} className="shrink-0 text-muted-foreground" />
            New playlist…
          </button>
        </>
      )}
    </div>
  );
}
