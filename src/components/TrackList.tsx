import { useRef } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { tracksForAction } from '../lib/drag';
import type { StartTrackDrag } from '../hooks/useTrackDrag';
import { formatTime } from '../lib/format';
import type { Playlist, Track } from '../types';
import type { TrackMenuRequest } from './TrackMenu';
import { FolderPlusIcon, ListMusicIcon, MusicNoteIcon, PlusIcon } from '../icons';

/** The bar above an open playlist. */
export function PlaylistHeader({
  playlist,
  onAddFiles,
  onAddFolder,
  onClose,
}: {
  playlist: Playlist;
  onAddFiles: () => void;
  onAddFolder: () => void;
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
        <Button size="sm" variant="ghost" onClick={onClose}>
          Back to library
        </Button>
      </div>
    </div>
  );
}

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
}

/**
 * The main track list. Single click selects (plain = one, Ctrl/Cmd = toggle,
 * Shift = range); double click plays; dragging takes the selection (or the
 * pressed row, if it is not selected) to a playlist in the sidebar, and
 * right-click (or the Menu key) opens the menu of track actions.
 */
export function TrackList({
  tracks,
  currentPath,
  view,
  libraryEmpty,
  onPlay,
  onAddFolder,
  onStartDrag,
  onOpenMenu,
  selected,
  onSelect,
}: TrackListProps) {
  const anchorRef = useRef(-1);

  const openMenu = (track: Track, listIndex: number, e: ReactMouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    // Right-clicking outside the selection selects that row, as file managers do.
    if (!selected.has(track.path)) {
      onSelect(new Set([track.path]));
      anchorRef.current = listIndex;
    }
    // Opened from the keyboard, the event may carry no position.
    const row = e.currentTarget;
    const box = row.getBoundingClientRect();
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    onOpenMenu({
      x: fromKeyboard ? box.left + 48 : e.clientX,
      y: fromKeyboard ? box.bottom : e.clientY,
      tracks: tracksForAction(tracks, selected, track),
      row,
    });
  };

  const handleClick = (track: Track, listIndex: number, e: ReactMouseEvent<HTMLButtonElement>) => {
    const anchor = anchorRef.current;
    if (e.shiftKey && anchor >= 0) {
      const lo = Math.min(anchor, listIndex);
      const hi = Math.max(anchor, listIndex);
      const next = new Set<string>();
      for (let i = lo; i <= hi; i++) {
        const t = tracks[i];
        if (t) next.add(t.path);
      }
      onSelect(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (next.has(track.path)) next.delete(track.path);
      else next.add(track.path);
      onSelect(next);
      anchorRef.current = listIndex;
    } else {
      onSelect(new Set([track.path]));
      anchorRef.current = listIndex;
    }
  };

  if (tracks.length === 0) {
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

  return (
    <>
      {/* The row index comes from map(): looking it up with findIndex made
          every render O(n²) in the track count. */}
      {tracks.map((track, listIndex) => {
        const active = track.path === currentPath;
        const isSelected = selected.has(track.path);
        return (
          <button
            key={track.path}
            onClick={(e) => handleClick(track, listIndex, e)}
            onPointerDown={(e) => onStartDrag(e, () => tracksForAction(tracks, selected, track))}
            onContextMenu={(e) => openMenu(track, listIndex, e)}
            onDoubleClick={() => onPlay(track)}
            onKeyDown={(e) => {
              // Keyboard equivalent of double-click.
              if (e.key === 'Enter') {
                e.preventDefault();
                onPlay(track);
              }
            }}
            aria-current={active ? 'true' : undefined}
            aria-pressed={isSelected}
            className={cn(
              'flex w-full items-center gap-3 border-b border-border/60 px-4 py-2 text-left transition-colors hover:bg-secondary',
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
    </>
  );
}
