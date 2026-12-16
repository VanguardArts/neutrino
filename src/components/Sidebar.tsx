import { useState } from 'react';
import { useActiveDrag } from '../hooks/useTrackDrag';
import { countTracks, encodeDropTarget } from '../lib/drag';
import { Button } from '../ui/button';
import { cn } from '../lib/utils';
import { folderLabel } from '../lib/tracks';
import type { PlaylistInfo } from '../types';
import { FolderIcon, ListMusicIcon, PlusIcon, XIcon } from '../icons';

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
  /** Resolves `true` when the playlist was created (the input then closes). */
  onCreatePlaylist: (name: string) => Promise<boolean>;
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
    onCreatePlaylist,
    droppedTrackCount,
    onCancelCreate,
  } = props;
  const drag = useActiveDrag();
  const newTarget = encodeDropTarget({ kind: 'new' });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const naming = creating || droppedTrackCount > 0;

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
            <button
              onClick={() => setCreating(true)}
              className="text-muted-foreground hover:text-foreground"
              aria-label="New playlist"
              title="New playlist"
            >
              <PlusIcon size={14} />
            </button>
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
              className={cn(
                'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary',
                activePlaylistId === pl.id && 'bg-secondary text-foreground',
                drag?.over === encodeDropTarget({ kind: 'playlist', id: pl.id }) &&
                  'track-selected text-foreground ring-1 ring-primary',
              )}
            >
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
    </aside>
  );
}
