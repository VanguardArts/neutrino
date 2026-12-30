import { useState } from 'react';
import { Button } from '../ui/button';
import { countTracks } from '../lib/drag';
import type { PlaylistInfo, Track } from '../types';
import {
  CopyIcon,
  FolderIcon,
  InfoIcon,
  ListMusicIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
  SkipForwardIcon,
  XIcon,
} from '../icons';
import { MenuList, MenuPanel, MenuSurface } from './ContextMenu';
import type { MenuItem } from './ContextMenu';

/** A request to open the track menu. */
export interface TrackMenuRequest {
  x: number;
  y: number;
  /** The tracks to act on: the selection, or the one clicked. Never empty. */
  tracks: Track[];
  /** Gets the focus back when the menu closes. */
  row: HTMLElement;
}

interface TrackMenuProps extends TrackMenuRequest {
  /** Playlists offered under "Add to playlist". */
  playlists: PlaylistInfo[];
  /** Set only while a playlist is shown. */
  onRemoveFromPlaylist?: () => void;
  onPlay: () => void;
  onPlayNext: () => void;
  onAddToQueue: () => void;
  onEditTags: () => void;
  /** Opens the details pane, even if it was closed. */
  onShowInfo: () => void;
  onAddToPlaylist: (playlistId: string) => void;
  /** Resolves `true` when the playlist was created (the menu then closes). */
  onCreatePlaylist: (name: string) => Promise<boolean>;
  onShowInFileManager: () => void;
  onCopyPath: () => void;
  onClose: () => void;
}

/** The context menu of the track list. */
export function TrackMenu(props: TrackMenuProps) {
  const { x, y, tracks, playlists, onClose } = props;
  const [naming, setNaming] = useState(false);
  const many = tracks.length > 1;

  const items: MenuItem[] = [
    {
      label: many ? `Play ${countTracks(tracks.length)}` : 'Play',
      icon: <PlayIcon size={13} />,
      onSelect: props.onPlay,
    },
    { label: 'Play next', icon: <SkipForwardIcon size={13} />, onSelect: props.onPlayNext },
    { label: 'Add to queue', icon: <QueueIcon size={13} />, onSelect: props.onAddToQueue },
    {
      label: 'Edit tags…',
      icon: <PencilIcon size={13} />,
      separated: true,
      disabled: many,
      onSelect: props.onEditTags,
    },
    { label: 'Track info', icon: <InfoIcon size={13} />, onSelect: props.onShowInfo },
    {
      label: 'Add to playlist',
      icon: <ListMusicIcon size={13} />,
      separated: true,
      submenu: [
        ...playlists.map((pl) => ({
          label: pl.name,
          icon: <ListMusicIcon size={13} />,
          onSelect: () => props.onAddToPlaylist(pl.id),
        })),
        {
          label: 'New playlist…',
          icon: <PlusIcon size={13} />,
          separated: playlists.length > 0,
          keepOpen: true,
          onSelect: () => setNaming(true),
        },
      ],
    },
    ...(props.onRemoveFromPlaylist
      ? [
          {
            label: 'Remove from this playlist',
            icon: <XIcon size={13} />,
            onSelect: props.onRemoveFromPlaylist,
          },
        ]
      : []),
    {
      label: 'Show in file manager',
      icon: <FolderIcon size={13} />,
      separated: true,
      onSelect: props.onShowInFileManager,
    },
    {
      label: many ? 'Copy paths' : 'Copy path',
      icon: <CopyIcon size={13} />,
      onSelect: props.onCopyPath,
    },
  ];

  return (
    <MenuSurface x={x} y={y} onClose={onClose}>
      {(anchor) =>
        naming ? (
          <MenuPanel anchor={anchor} role="dialog" label="New playlist">
            <NewPlaylistForm
              count={tracks.length}
              onSubmit={async (name) => {
                if (await props.onCreatePlaylist(name)) onClose();
              }}
            />
          </MenuPanel>
        ) : (
          <MenuList label="Track actions" items={items} anchor={anchor} onClose={onClose} />
        )
      }
    </MenuSurface>
  );
}

function NewPlaylistForm({
  count,
  onSubmit,
}: {
  count: number;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="p-1"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed || busy) return;
        setBusy(true);
        void onSubmit(trimmed).finally(() => setBusy(false));
      }}
    >
      <div className="pb-1.5 text-xs text-muted-foreground">
        New playlist with {countTracks(count)}
      </div>
      <div className="flex items-center gap-1">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Playlist name…"
          aria-label="Playlist name"
          className="h-7 w-full rounded-md border border-input bg-card px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
        />
        <Button size="sm" type="submit" disabled={busy}>
          Create
        </Button>
      </div>
    </form>
  );
}
