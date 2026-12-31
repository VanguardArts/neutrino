import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { Empty } from '../ui/empty';
import type { TrackGroup } from '../lib/albums';
import { scrollToRow } from '../lib/rows';
import type { StartTrackDrag } from '../hooks/useTrackDrag';
import { useVirtualRows } from '../hooks/useVirtualRows';
import type { TrackMenuRequest } from './TrackMenu';
import { Cover } from './Cover';
import { MusicNoteIcon } from '../icons';

const MIN_TILE = 150;
const GAP = 16;
const PADDING = 16;
/** Height of the two lines of text below a cover, with their margin. */
const TEXT = 46;

interface GroupGridProps {
  groups: TrackGroup[];
  onOpen: (key: string) => void;
  onStartDrag: StartTrackDrag;
  onOpenMenu: (request: TrackMenuRequest) => void;
  /** Keeps the scroll position while a group is open. */
  scrollMemory: RefObject<number>;
}

/**
 * Albums or artists as covers. A click opens one; dragging or right-clicking
 * works on all of its tracks. The arrow keys move between tiles.
 */
export function GroupGrid(props: GroupGridProps) {
  const { groups, scrollMemory } = props;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth - 2 * PADDING);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_TILE + GAP)));
  const tile = Math.max(1, (width - GAP * (columns - 1)) / columns);
  const rowHeight = tile + TEXT + GAP;
  const rowCount = Math.ceil(groups.length / columns);
  const { start, end, update } = useVirtualRows(scrollerRef, rowCount, rowHeight, 2);

  // The body only has its full height once the width is known.
  const restoredRef = useRef(false);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || width <= 0 || restoredRef.current) return;
    restoredRef.current = true;
    el.scrollTop = scrollMemory.current;
    update();
  }, [width, scrollMemory, update]);

  const onKeyDown = (index: number, e: ReactKeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = index + step;
    const el = scrollerRef.current;
    if (!el || next < 0 || next >= groups.length) return;
    const row = Math.floor(next / columns);
    el.scrollTop = scrollToRow(row, el.scrollTop, el.clientHeight - PADDING, rowHeight);
    // The tile must exist before it can be focused.
    flushSync(update);
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-tile="${next}"]`)
      ?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={scrollerRef}
      onScroll={(e) => {
        if (restoredRef.current) scrollMemory.current = e.currentTarget.scrollTop;
      }}
      className="min-h-0 flex-1 overflow-y-auto"
      style={{ padding: PADDING }}
    >
      {groups.length === 0 && (
        <Empty className="h-[50vh]" icon={<MusicNoteIcon size={40} />} title="No matches" />
      )}
      <div
        ref={bodyRef}
        className="relative"
        style={{ height: Math.max(0, rowCount * rowHeight - GAP) }}
      >
        {width > 0 &&
          groups.slice(start * columns, end * columns).map((group, i) => {
            const index = start * columns + i;
            return (
              <button
                key={group.key}
                data-tile={index}
                onClick={() => props.onOpen(group.key)}
                onPointerDown={(e) => props.onStartDrag(e, () => group.tracks)}
                onKeyDown={(e) => onKeyDown(index, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  const fromKeyboard = e.clientX === 0 && e.clientY === 0;
                  props.onOpenMenu({
                    x: fromKeyboard ? box.left + 24 : e.clientX,
                    y: fromKeyboard ? box.top + 24 : e.clientY,
                    tracks: group.tracks,
                    row: e.currentTarget,
                  });
                }}
                className="group absolute rounded-md text-left"
                style={{
                  width: tile,
                  left: (index % columns) * (tile + GAP),
                  top: Math.floor(index / columns) * rowHeight,
                }}
              >
                <Cover
                  path={group.tracks[0].path}
                  className="aspect-square w-full transition-opacity group-hover:opacity-80"
                />
                <span className="mt-1.5 block truncate text-sm">{group.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {group.subtitle || `${group.tracks.length} tracks`}
                </span>
              </button>
            );
          })}
      </div>
    </div>
  );
}
