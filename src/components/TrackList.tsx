import { useCallback, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { tracksForAction } from '../lib/drag';
import type { StartTrackDrag } from '../hooks/useTrackDrag';
import { formatTime } from '../lib/format';
import type { Playlist, PlaylistInfo, Track } from '../types';
import { AddToPlaylistMenu } from './AddToPlaylistMenu';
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
  /** Playlists offered in the context menu. */
  playlists: PlaylistInfo[];
  onAddToPlaylist: (id: string, paths: string[]) => void;
  onCreatePlaylistWith: (name: string, paths: string[]) => Promise<boolean>;
}

interface MenuState {
  x: number;
  y: number;
  paths: string[];
  /** Gets the focus back when the menu closes. */
  row: HTMLElement;
}

/**
 * The main track list. Single click selects (plain = one, Ctrl/Cmd = toggle,
 * Shift = range); double click plays; dragging takes the selection (or the
 * pressed row, if it is not selected) to a playlist in the sidebar, and
 * right-click (or the Menu key) offers the same from a menu.
 */
export function TrackList({
  tracks,
  currentPath,
  view,
  libraryEmpty,
  onPlay,
  onAddFolder,
  onStartDrag,
  playlists,
  onAddToPlaylist,
  onCreatePlaylistWith,
}: TrackListProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef(-1);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRow = menu?.row;
  const closeMenu = useCallback(() => {
    setMenu(null);
    menuRow?.focus({ preventScroll: true });
  }, [menuRow]);

  const openMenu = (track: Track, listIndex: number, e: ReactMouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    // Right-clicking outside the selection selects that row, as file managers do.
    if (!selected.has(track.path)) {
      setSelected(new Set([track.path]));
      anchorRef.current = listIndex;
    }
    // Opened from the keyboard, the event may carry no position.
    const row = e.currentTarget;
    const box = row.getBoundingClientRect();
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    setMenu({
      x: fromKeyboard ? box.left + 48 : e.clientX,
      y: fromKeyboard ? box.bottom : e.clientY,
      paths: tracksForAction(tracks, selected, track).map((t) => t.path),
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
      setSelected(next);
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(track.path)) next.delete(track.path);
        else next.add(track.path);
        return next;
      });
      anchorRef.current = listIndex;
    } else {
      setSelected(new Set([track.path]));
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
      {menu && (
        <AddToPlaylistMenu
          x={menu.x}
          y={menu.y}
          trackCount={menu.paths.length}
          playlists={playlists}
          onAdd={(id) => onAddToPlaylist(id, menu.paths)}
          onCreate={(name) => onCreatePlaylistWith(name, menu.paths)}
          onClose={closeMenu}
        />
      )}
    </>
  );
}
