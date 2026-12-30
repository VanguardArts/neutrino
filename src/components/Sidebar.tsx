import { useCallback, useRef, useState } from 'react';
import { useActiveDrag } from '../hooks/useTrackDrag';
import { countTracks, encodeDropTarget } from '../lib/drag';
import { Button } from '../ui/button';
import { cn } from '../lib/utils';
import { folderLabel } from '../lib/tracks';
import type { PlaylistInfo } from '../types';
import { ImportIcon, FolderIcon, ListMusicIcon, PencilIcon, PlusIcon, XIcon } from '../icons';
import { MenuList, MenuSurface } from './ContextMenu';

interface SidebarProps {
  folders: string[];
  activeFolder: string | null;
  scanning: boolean;
  playlists: PlaylistInfo[];
  activePlaylistId: string | null;
  /** Footer count text, e.g. "120 tracks". */
  countLabel: string;
  onShowLibrary: () => void;
  onShowFolder: (folder: string) => void;
  onRemoveFolder: (folder: string) => void;
  onOpenPlaylist: (id: string) => void;
  onDeletePlaylist: (id: string) => void;
  onRenamePlaylist: (id: string, name: string) => void;
  /** Resolves `true` when the playlist was created (the input then closes). */
  onCreatePlaylist: (name: string) => Promise<boolean>;
  onImportPlaylist: () => void;
  /** Tracks dropped on "new playlist": opens the name box to collect a name. */
  droppedTrackCount: number;
  /** The name box was closed without creating a playlist. */
  onCancelCreate: () => void;
}

/** Library folders and playlists. */
export function Sidebar(props: SidebarProps) {
  const {
    folders,
    activeFolder,
    scanning,
    playlists,
    activePlaylistId,
    countLabel,
    onShowLibrary,
    onShowFolder,
    onRemoveFolder,
    onOpenPlaylist,
    onDeletePlaylist,
    onRenamePlaylist,
    onCreatePlaylist,
    onImportPlaylist,
    droppedTrackCount,
    onCancelCreate,
  } = props;
  const drag = useActiveDrag();
  const newTarget = encodeDropTarget({ kind: 'new' });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const naming = creating || droppedTrackCount > 0;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    playlist: PlaylistInfo;
    row: HTMLElement;
  } | null>(null);
  const menuRow = menu?.row;
  const closeMenu = useCallback(() => {
    setMenu(null);
    menuRow?.focus({ preventScroll: true });
  }, [menuRow]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreatePlaylist(trimmed)) {
      setName('');
      setCreating(false);
    }
  };

  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r md:flex">
      <div className="flex items-center justify-between px-4 py-3">
        <button
          onClick={onShowLibrary}
          className={cn(
            'caption',
            activePlaylistId === null && activeFolder === null
              ? 'text-primary'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Library
        </button>
        {scanning && <div className="caption text-primary">Scanning…</div>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" data-drag-scroll>
        <div className="flex flex-col gap-1 px-3 pb-3">
          {folders.map((f) => (
            <div
              key={f}
              onClick={() => onShowFolder(f)}
              className={cn(
                'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary',
                activePlaylistId === null && activeFolder === f && 'bg-secondary text-foreground',
              )}
              title={f}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                aria-current={activePlaylistId === null && activeFolder === f ? 'true' : undefined}
              >
                <FolderIcon size={13} className="shrink-0" />
                <span className="truncate">{folderLabel(f)}</span>
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveFolder(f);
                }}
                className="ml-auto shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                aria-label={`Remove ${f}`}
                title="Remove folder"
              >
                <XIcon size={13} />
              </button>
            </div>
          ))}
          {folders.length === 0 && (
            <div className="px-2 py-1 text-xs text-muted-foreground">No folders yet.</div>
          )}
        </div>

        {/* Playlists */}
        <div className="flex flex-col gap-1 border-t px-3 py-2">
          <div className="flex items-center justify-between px-2 pb-1">
            <div className="caption">Playlists</div>
            <div className="flex gap-2">
              <button
                onClick={onImportPlaylist}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Import playlist"
                title="Import an M3U playlist"
              >
                <ImportIcon size={14} />
              </button>
              <button
                onClick={() => setCreating(true)}
                className="text-muted-foreground hover:text-foreground"
                aria-label="New playlist"
                title="New playlist"
              >
                <PlusIcon size={14} />
              </button>
            </div>
          </div>
          {droppedTrackCount > 0 && (
            <div className="px-2 text-xs text-muted-foreground">
              New playlist with {countTracks(droppedTrackCount)}
            </div>
          )}
          {naming && (
            <div className="flex items-center gap-1 px-2 pb-1">
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                  if (e.key === 'Escape') {
                    setCreating(false);
                    setName('');
                    onCancelCreate();
                  }
                }}
                placeholder="Playlist name…"
                className="h-7 w-full rounded-md border border-input bg-card px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
              />
              <Button size="sm" onClick={submit}>
                Create
              </Button>
            </div>
          )}
          {playlists.map((pl) => (
            <div
              key={pl.id}
              data-drop-target={encodeDropTarget({ kind: 'playlist', id: pl.id })}
              onClick={() => onOpenPlaylist(pl.id)}
              onContextMenu={(e) => {
                if (renamingId === pl.id) return; // the text field's own menu
                e.preventDefault();
                const row = e.currentTarget.querySelector('button') ?? e.currentTarget;
                const box = row.getBoundingClientRect();
                // Opened from the keyboard, the event may carry no position.
                const atPointer = e.clientX !== 0 || e.clientY !== 0;
                setMenu({
                  x: atPointer ? e.clientX : box.left,
                  y: atPointer ? e.clientY : box.bottom,
                  playlist: pl,
                  row,
                });
              }}
              className={cn(
                'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary',
                activePlaylistId === pl.id && 'bg-secondary text-foreground',
                drag?.over === encodeDropTarget({ kind: 'playlist', id: pl.id }) &&
                  'track-selected text-foreground ring-1 ring-primary',
              )}
            >
              {renamingId === pl.id ? (
                <RenameField
                  name={pl.name}
                  onDone={(next) => {
                    setRenamingId(null);
                    if (next) onRenamePlaylist(pl.id, next);
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    aria-current={activePlaylistId === pl.id ? 'true' : undefined}
                  >
                    <ListMusicIcon size={13} className="shrink-0" />
                    <span className="truncate">{pl.name}</span>
                    <span className="ml-auto shrink-0 text-[0.6rem] tabular text-muted-foreground">
                      {pl.trackCount}
                    </span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePlaylist(pl.id);
                    }}
                    className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={`Delete ${pl.name}`}
                    title="Delete playlist"
                  >
                    <XIcon size={13} />
                  </button>
                </>
              )}
            </div>
          ))}
          {drag ? (
            <div
              data-drop-target={newTarget}
              className={cn(
                'flex items-center gap-2 rounded-md border border-dashed border-border-strong px-2 py-1.5 text-xs text-muted-foreground',
                drag.over === newTarget && 'track-selected border-primary text-foreground',
              )}
            >
              <PlusIcon size={13} className="shrink-0" />
              {playlists.length === 0 ? 'Drop here to create a playlist' : 'New playlist'}
            </div>
          ) : (
            playlists.length === 0 &&
            !naming && (
              <div className="px-2 py-1 text-xs text-muted-foreground">No playlists yet.</div>
            )
          )}
        </div>
      </div>

      <div className="border-t px-4 py-3">
        <div className="caption">{countLabel}</div>
      </div>
      {menu && (
        <MenuSurface x={menu.x} y={menu.y} onClose={closeMenu}>
          {(anchor) => (
            <MenuList
              label={`Actions for ${menu.playlist.name}`}
              anchor={anchor}
              onClose={closeMenu}
              items={[
                {
                  label: 'Rename…',
                  icon: <PencilIcon size={13} />,
                  onSelect: () => setRenamingId(menu.playlist.id),
                },
                {
                  label: 'Delete playlist',
                  icon: <XIcon size={13} />,
                  onSelect: () => onDeletePlaylist(menu.playlist.id),
                },
              ]}
            />
          )}
        </MenuSurface>
      )}
    </aside>
  );
}

/** Edits a playlist's name in place. Enter or leaving the field saves, Escape cancels. */
function RenameField({
  name,
  onDone,
}: {
  name: string;
  /** The new name, or `null` when it is unchanged, empty, or cancelled. */
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(name);
  // Removing the field also blurs it; only the first outcome counts.
  const doneRef = useRef(false);
  const finish = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = value.trim();
    onDone(save && next && next !== name ? next : null);
  };
  return (
    <input
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      aria-label={`Rename ${name}`}
      className="h-6 w-full rounded-md border border-input bg-card px-1.5 text-xs text-foreground outline-none focus:border-ring"
    />
  );
}
