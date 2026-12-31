import { useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { parseDropTarget, tracksForAction } from '../lib/drag';
import { scrollToRow } from '../lib/rows';
import { toggleSort, type SortKey, type TrackSort } from '../lib/tracks';
import { useActiveDrag } from '../hooks/useTrackDrag';
import type { StartTrackDrag } from '../hooks/useTrackDrag';
import { useVirtualRows } from '../hooks/useVirtualRows';
import { formatTime } from '../lib/format';
import type { Playlist, Track } from '../types';
import type { TrackMenuRequest } from './TrackMenu';
import {
  ExportIcon,
  FolderPlusIcon,
  ListMusicIcon,
  MusicNoteIcon,
  PlusIcon,
  SortIcon,
} from '../icons';

/** The bar above an open playlist. */
export function PlaylistHeader({
  playlist,
  onAddFiles,
  onAddFolder,
  onExport,
  onClose,
}: {
  playlist: Playlist;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onExport: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-2 border-b px-4 py-2">
      <ListMusicIcon size={15} className="text-primary" />
      <span className="truncate text-sm font-medium">{playlist.name}</span>
      <span className="text-xs tabular text-muted-foreground">{playlist.tracks.length}</span>
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="secondary" onClick={onAddFiles}>
          <PlusIcon size={14} /> Add files
        </Button>
        <Button size="sm" variant="secondary" onClick={onAddFolder}>
          <FolderPlusIcon size={14} /> Add folder
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onExport}
          aria-label="Export playlist"
          title="Export as M3U"
        >
          <ExportIcon size={14} />
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Back to library
        </Button>
      </div>
    </div>
  );
}

/** Every row has this height, so that only the visible ones need to exist. */
const ROW = 53;
const HEADER = 32;

interface TrackListProps {
  tracks: Track[];
  currentPath: string | null;
  /** What is being shown, for the empty state. */
  view: 'playlist' | 'folder' | 'library';
  libraryEmpty: boolean;
  onPlay: (track: Track) => void;
  onAddFolder: () => void;
  onStartDrag: StartTrackDrag;
  onOpenMenu: (request: TrackMenuRequest) => void;
  /** Paths of the selected tracks. */
  selected: Set<string>;
  onSelect: (paths: Set<string>) => void;
  /** Shows column headers that sort. Playlists have an order of their own. */
  sort?: TrackSort;
  onSort?: (sort: TrackSort) => void;
  /** Lets tracks be dragged, or moved with Alt+Up/Down, to before a row. */
  onReorder?: (paths: string[], index: number) => void;
}

/**
 * The main track list. Single click selects (plain = one, Ctrl/Cmd = toggle,
 * Shift = range), as do the arrow keys; double click or Enter plays; dragging
 * takes the selection (or the pressed row, if it is not selected) to a playlist
 * in the sidebar, and right-click (or the Menu key) opens the track menu.
 */
export function TrackList(props: TrackListProps) {
  const { tracks, currentPath, onPlay, selected, onSelect, sort, onSort, onReorder } = props;
  const anchorRef = useRef(-1);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { start, end, update } = useVirtualRows(scrollerRef, tracks.length, ROW);
  const headerHeight = sort ? HEADER : 0;

  // A row can only be focused once it exists, which may be after scrolling.
  const focusRef = useRef<string | null>(null);
  useEffect(() => {
    const path = focusRef.current;
    if (path === null) return;
    for (const row of bodyRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []) {
      if (row.dataset.path !== path) continue;
      focusRef.current = null;
      row.focus({ preventScroll: true });
      return;
    }
  });
  const reveal = (path: string, index: number) => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = scrollToRow(index, el.scrollTop, el.clientHeight, ROW, headerHeight);
    update();
    focusRef.current = path;
  };

  const drag = useActiveDrag();
  const target = onReorder ? parseDropTarget(drag?.over) : null;

  const selectRange = (from: number, to: number) => {
    const range = tracks.slice(Math.min(from, to), Math.max(from, to) + 1);
    onSelect(new Set(range.map((t) => t.path)));
  };

  const openMenu = (track: Track, index: number, e: ReactMouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    // Right-clicking outside the selection selects that row, as file managers do.
    if (!selected.has(track.path)) {
      onSelect(new Set([track.path]));
      anchorRef.current = index;
    }
    // Opened from the keyboard, the event may carry no position.
    const row = e.currentTarget;
    const box = row.getBoundingClientRect();
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    props.onOpenMenu({
      x: fromKeyboard ? box.left + 48 : e.clientX,
      y: fromKeyboard ? box.bottom : e.clientY,
      tracks: tracksForAction(tracks, selected, track),
      row,
    });
  };

  const handleClick = (track: Track, index: number, e: ReactMouseEvent<HTMLButtonElement>) => {
    const anchor = anchorRef.current;
    if (e.shiftKey && anchor >= 0) {
      selectRange(anchor, index);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (next.has(track.path)) next.delete(track.path);
      else next.add(track.path);
      onSelect(next);
    } else {
      onSelect(new Set([track.path]));
    }
    anchorRef.current = index;
  };

  const handleKey = (track: Track, index: number, e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      // Keyboard equivalent of double-click.
      e.preventDefault();
      onPlay(track);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const step = e.key === 'ArrowUp' ? -1 : 1;

    if (e.altKey) {
      if (!onReorder) return;
      const moving = tracksForAction(tracks, selected, track);
      const first = tracks.indexOf(moving[0]);
      const last = tracks.indexOf(moving[moving.length - 1]);
      const at = step < 0 ? first - 1 : last + 2;
      if (at < 0 || at > tracks.length) return;
      onReorder(
        moving.map((t) => t.path),
        at,
      );
      reveal(track.path, index + step);
      return;
    }

    const next = tracks[index + step];
    if (!next) return;
    if (e.shiftKey && anchorRef.current >= 0) {
      selectRange(anchorRef.current, index + step);
    } else {
      onSelect(new Set([next.path]));
      anchorRef.current = index + step;
    }
    reveal(next.path, index + step);
  };

  if (tracks.length === 0) return <NoTracks {...props} />;

  return (
    <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto" data-drag-scroll>
      {sort && onSort && <ColumnHeaders sort={sort} onSort={onSort} />}
      <div
        ref={bodyRef}
        className="relative"
        style={{ height: tracks.length * ROW }}
        data-drop-rows={onReorder ? tracks.length : undefined}
        data-row-height={ROW}
      >
        {tracks.slice(start, end).map((track, i) => {
          const index = start + i;
          const active = track.path === currentPath;
          const isSelected = selected.has(track.path);
          return (
            <button
              key={track.path}
              data-path={track.path}
              onClick={(e) => handleClick(track, index, e)}
              onPointerDown={(e) =>
                props.onStartDrag(e, () => tracksForAction(tracks, selected, track))
              }
              onContextMenu={(e) => openMenu(track, index, e)}
              onDoubleClick={() => onPlay(track)}
              onKeyDown={(e) => handleKey(track, index, e)}
              aria-current={active ? 'true' : undefined}
              aria-pressed={isSelected}
              style={{ top: index * ROW, height: ROW }}
              className={cn(
                'absolute inset-x-0 flex items-center gap-3 border-b border-border/60 px-4 text-left transition-colors hover:bg-secondary',
                active && 'bg-secondary',
                isSelected && !active && 'track-selected',
              )}
            >
              <span
                className={cn(
                  'w-8 shrink-0 text-right text-xs tabular text-muted-foreground',
                  active && 'text-primary',
                )}
              >
                {track.trackNumber ?? ''}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate text-sm', active && 'text-primary')}>
                  {track.title}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {track.artist ?? 'Unknown artist'}
                </span>
              </span>
              <span className="hidden w-40 truncate text-xs text-muted-foreground sm:block">
                {track.album ?? ''}
              </span>
              <span className="w-12 shrink-0 text-right text-xs tabular text-muted-foreground">
                {formatTime(track.durationSecs)}
              </span>
            </button>
          );
        })}
        {target?.kind === 'row' && (
          <div
            className="pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded bg-primary"
            style={{ top: Math.max(0, target.index * ROW - 1) }}
          />
        )}
      </div>
    </div>
  );
}

function ColumnHeaders({ sort, onSort }: { sort: TrackSort; onSort: (sort: TrackSort) => void }) {
  const header = (key: SortKey, label: string) => {
    const active = sort.key === key;
    const direction = sort.descending ? 'descending' : 'ascending';
    return (
      <button
        onClick={() => onSort(toggleSort(sort, key))}
        aria-label={active ? `${label}, sorted ${direction}` : `Sort by ${label.toLowerCase()}`}
        className={cn(
          'caption inline-flex items-center gap-1 hover:text-foreground',
          active && 'text-primary',
        )}
      >
        {label}
        {active && <SortIcon size={11} className={cn(sort.descending && 'rotate-180')} />}
      </button>
    );
  };
  return (
    <div
      className="sticky top-0 z-20 flex items-center gap-3 border-b bg-background px-4"
      style={{ height: HEADER }}
    >
      <span className="caption w-8 shrink-0 text-right">#</span>
      <span className="flex min-w-0 flex-1 gap-4">
        {header('title', 'Title')}
        {header('artist', 'Artist')}
      </span>
      <span className="hidden w-40 sm:flex">{header('album', 'Album')}</span>
      <span className="flex w-12 shrink-0 justify-end">{header('duration', 'Time')}</span>
    </div>
  );
}

function NoTracks({ view, libraryEmpty, onAddFolder }: TrackListProps) {
  return (
    <Empty
      className="h-[60vh]"
      icon={<MusicNoteIcon size={40} />}
      title={
        view === 'playlist'
          ? 'Playlist is empty'
          : view === 'folder'
            ? 'No tracks in this folder'
            : libraryEmpty
              ? 'Your library is empty'
              : 'No matches'
      }
      description={
        view === 'playlist'
          ? 'Use "Add files" or "Add folder" above to add music.'
          : view === 'folder'
            ? 'Go back to Library, or add a different folder.'
            : libraryEmpty
              ? 'Add a folder of music to get started. Everything stays on this device.'
              : 'Try a different search.'
      }
      action={
        libraryEmpty && view !== 'playlist' ? (
          <Button onClick={onAddFolder}>
            <FolderPlusIcon size={15} />
            Add a music folder
          </Button>
        ) : undefined
      }
    />
  );
}
