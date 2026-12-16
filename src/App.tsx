import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { MediaControlAction, Track } from './types';
import { isTauri, showInFileManager } from './tauri';
import { copyText } from './lib/clipboard';
import { isUnderFolder } from './lib/tracks';
import { cycleMode, modeFromRepeat } from './lib/queue';
import { usePlayback } from './hooks/usePlayback';
import { useLibrary } from './hooks/useLibrary';
import { usePlaylists } from './hooks/usePlaylists';
import { usePersistedSettings } from './hooks/usePersistedSettings';
import { useTheme } from './hooks/useTheme';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useOpenedFiles } from './hooks/useOpenedFiles';
import { useTauriEvent } from './hooks/useTauriEvent';
import { useTrackDrag } from './hooks/useTrackDrag';
import { usePanes } from './hooks/usePanes';
import { useUpdater } from './hooks/useUpdater';
import { PaneButtons } from './components/PaneButtons';
import { DragLabel } from './components/DragLabel';
import { UpdateButton } from './components/UpdateButton';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { PlaylistHeader, TrackList } from './components/TrackList';
import { TrackMenu } from './components/TrackMenu';
import type { TrackMenuRequest } from './components/TrackMenu';
import { RightPanel } from './components/RightPanel';
import { Transport } from './components/Transport';
import { MetadataEditor } from './MetadataEditor';
import { Equalizer } from './Equalizer';
import { useToast } from './components/Toasts';

/**
 * Composition root: wires the feature hooks (playback, library, playlists,
 * settings, shortcuts, OS integration) to the layout components.
 */
export default function App() {
  const { reportError, notify } = useToast();

  const playback = usePlayback(reportError);
  const library = useLibrary(reportError);
  const pl = usePlaylists(reportError, notify);
  const settings = usePersistedSettings(reportError, {
    folders: library.folders,
    setFolders: library.setFolders,
    mode: playback.mode,
    setMode: playback.setMode,
    volume: playback.player.volume,
    restoreVolume: playback.restoreVolume,
  });
  useTheme(settings.theme, settings.accent);
  const updater = useUpdater(reportError, notify, settings.loaded && settings.autoUpdateCheck);

  const [appVersion, setAppVersion] = useState('');
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [eqOpen, setEqOpen] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    getVersion()
      .then(setAppVersion)
      .catch((e) => console.warn('[neutrino] version unavailable:', e));
  }, []);

  const { tracks, activeFolder } = library;
  const { activePlaylist } = pl;
  const { player, playFrom } = playback;

  // The list playback starts from: the open playlist, or the whole library.
  const sourceList = activePlaylist ? activePlaylist.tracks : tracks;

  // The list shown in the main pane: the active playlist, or the library
  // filtered by search and (optionally) the selected folder.
  const displayed = activePlaylist
    ? activePlaylist.tracks
    : activeFolder
      ? library.visible.filter((t) => isUnderFolder(t.path, activeFolder))
      : library.visible;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selection = displayed.filter((t) => selected.has(t.path));

  // The area beside the sidebar, whose height the right panel divides.
  const bodyRef = useRef<HTMLDivElement>(null);
  const { setPanel } = settings;
  const panes = usePanes(bodyRef, settings.panel, setPanel);

  // Resolved from the backend's `player.path` so it survives switching between
  // library and playlist views.
  const currentTrack = useMemo(() => {
    if (!player.path) return null;
    const inPlaylist = activePlaylist?.tracks.find((t) => t.path === player.path);
    return inPlaylist ?? tracks.find((t) => t.path === player.path) ?? null;
  }, [player.path, activePlaylist, tracks]);

  const isPlaying = player.playing && currentTrack !== null;

  const playTrack = (track: Track) => {
    const i = sourceList.findIndex((t) => t.path === track.path);
    if (i >= 0) void playFrom(sourceList, i);
  };

  // Files opened externally are merged into the library and autoplay from it.
  const { addOpenedFiles } = library;
  const applyOpenedPaths = useCallback(
    async (paths: string[]) => {
      const unique = Array.from(new Set(paths.filter((p) => p && p.trim() !== '')));
      if (unique.length === 0) return;
      const { loaded, list } = await addOpenedFiles(unique);
      if (loaded.length === 0) return;
      const i = list.findIndex((t) => t.path === loaded[0].path);
      if (i >= 0) await playFrom(list, i);
    },
    [addOpenedFiles, playFrom],
  );
  useOpenedFiles(applyOpenedPaths, reportError);

  useGlobalShortcuts({
    togglePlay: () => void playback.togglePlay(sourceList),
    stop: () => void playback.stopPlayback(),
    seekBy: playback.seekBy,
    seekStepSecs: settings.seekStepSecs,
  });

  // OS media keys / media widget.
  const handleMediaControl = (msg: MediaControlAction) => {
    switch (msg.action) {
      case 'play':
        playback.playOrResume(sourceList);
        break;
      case 'pause':
        playback.pauseIfPlaying();
        break;
      case 'playPause':
        void playback.togglePlay(sourceList);
        break;
      case 'stop':
        void playback.stopPlayback();
        break;
      case 'next':
        playback.next();
        break;
      case 'previous':
        playback.prev();
        break;
      case 'seekTo':
        playback.onSeek(msg.secs);
        break;
      case 'seekBy':
        playback.seekBy(msg.secs);
        break;
      case 'setVolume':
        void playback.onVolume(msg.volume);
        break;
      case 'setShuffle':
        playback.setMode(msg.shuffle ? 'shuffle' : 'normal');
        break;
      case 'setRepeat':
        playback.setMode(modeFromRepeat(msg.repeat));
        break;
      case 'raise':
        getCurrentWindow()
          .setFocus()
          .catch((e) => reportError('Could not focus the window', e));
        break;
      case 'quit':
        break;
    }
  };
  useTauriEvent<MediaControlAction>('media-control', handleMediaControl, (e) =>
    reportError('OS media controls unavailable', e),
  );

  // Tracks dragged from the list. Dropped on "new playlist", they wait here
  // until the sidebar's name box is submitted or cancelled.
  const [droppedPaths, setDroppedPaths] = useState<string[]>([]);
  const startDrag = useTrackDrag((dragged, target) => {
    const paths = dragged.map((t) => t.path);
    if (target.kind === 'new') setDroppedPaths(paths);
    else void pl.addTracksTo(target.id, paths);
  });
  const createPlaylist = async (name: string) => {
    if (droppedPaths.length === 0) return pl.create(name);
    const created = await pl.createWithTracks(name, droppedPaths);
    if (created) setDroppedPaths([]);
    return created;
  };

  const [trackMenu, setTrackMenu] = useState<TrackMenuRequest | null>(null);
  const menuRow = trackMenu?.row;
  const closeTrackMenu = useCallback(() => {
    setTrackMenu(null);
    menuRow?.focus({ preventScroll: true });
  }, [menuRow]);
  const menuTracks = trackMenu?.tracks ?? [];
  const menuPaths = menuTracks.map((t) => t.path);

  const { closePlaylist, openPlaylist, reloadOpenPlaylist } = pl;
  const showLibrary = () => {
    closePlaylist();
    library.setActiveFolder(null);
  };
  const showFolder = (folder: string) => {
    closePlaylist();
    library.setActiveFolder(folder);
  };

  const { refreshTrack } = library;
  const handleTagsSaved = useCallback(() => {
    if (!editingTrack) return;
    void refreshTrack(editingTrack.path);
    void reloadOpenPlaylist();
  }, [editingTrack, refreshTrack, reloadOpenPlaylist]);

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <Header
        search={library.search}
        onSearch={library.setSearch}
        onAddFolder={library.addFolder}
        settings={{
          theme: settings.theme,
          onTheme: settings.setTheme,
          accent: settings.accent,
          onAccent: settings.setAccent,
          seekStepSecs: settings.seekStepSecs,
          onSeekStep: settings.setSeekStepSecs,
          replayGainMode: settings.replayGainMode,
          replayGainPreamp: settings.replayGainPreamp,
          onReplayGain: settings.applyReplayGain,
          appVersion,
          onCheckForUpdates: () => void updater.checkNow(),
          autoUpdateCheck: settings.autoUpdateCheck,
          onAutoUpdateCheck: settings.setAutoUpdateCheck,
        }}
        extra={
          <>
            <UpdateButton
              {...updater}
              currentVersion={appVersion}
              onInstall={() => void updater.install()}
            />
            <PaneButtons visible={panes.visible} onToggle={panes.setPane} />
          </>
        }
      />

      <div ref={bodyRef} className="relative flex min-h-0 flex-1">
        <Sidebar
          folders={library.folders}
          activeFolder={activeFolder}
          scanning={library.scanning}
          playlists={pl.playlists}
          activePlaylistId={pl.activePlaylistId}
          countLabel={
            activePlaylist
              ? `${activePlaylist.tracks.length} in playlist`
              : `${tracks.length} tracks`
          }
          onShowLibrary={showLibrary}
          onShowFolder={showFolder}
          onRemoveFolder={library.removeFolder}
          onOpenPlaylist={(id) => void openPlaylist(id)}
          onDeletePlaylist={(id) => void pl.remove(id)}
          onRenamePlaylist={(id, name) => void pl.rename(id, name)}
          onCreatePlaylist={createPlaylist}
          droppedTrackCount={droppedPaths.length}
          onCancelCreate={() => setDroppedPaths([])}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          {activePlaylist && (
            <PlaylistHeader
              playlist={activePlaylist}
              onAddFiles={pl.addFiles}
              onAddFolder={pl.addFolder}
              onClose={closePlaylist}
            />
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="overflow-y-auto">
              <TrackList
                tracks={displayed}
                currentPath={currentTrack?.path ?? null}
                view={activePlaylist ? 'playlist' : activeFolder ? 'folder' : 'library'}
                libraryEmpty={tracks.length === 0}
                onPlay={playTrack}
                onAddFolder={library.addFolder}
                onStartDrag={startDrag}
                onOpenMenu={setTrackMenu}
                selected={selected}
                onSelect={setSelected}
              />
            </div>
          </div>
        </main>

        <RightPanel
          visible={panes.visible}
          overlay={!panes.wide}
          height={panes.height}
          split={settings.panel.split}
          onSplit={(split) => setPanel((p) => ({ ...p, split }))}
          onClosePane={(id) => panes.setPane(id, false)}
          nowPlaying={{ track: currentTrack, artwork: playback.artwork, isPlaying }}
          selection={selection}
          onPlay={playTrack}
          onEditTags={setEditingTrack}
        />
      </div>

      <Transport
        player={player}
        track={currentTrack}
        isPlaying={isPlaying}
        mode={playback.mode}
        eqEnabled={settings.eqEnabled}
        onSeek={playback.onSeek}
        onCycleMode={() => playback.setMode(cycleMode(playback.mode))}
        onOpenEq={() => setEqOpen(true)}
        onPrev={playback.prev}
        onTogglePlay={() => void playback.togglePlay(sourceList)}
        onNext={playback.next}
        onToggleMute={() => void playback.toggleMute()}
        onVolume={(v) => void playback.onVolume(v)}
      />

      <DragLabel />

      {trackMenu && (
        <TrackMenu
          {...trackMenu}
          playlists={pl.playlists.filter((p) => p.id !== pl.activePlaylistId)}
          // One track plays within the list it is in, like a double-click;
          // several become the queue themselves.
          onPlay={() =>
            menuTracks.length === 1 ? playTrack(menuTracks[0]) : void playFrom(menuTracks, 0)
          }
          onEditTags={() => setEditingTrack(menuTracks[0])}
          onShowInfo={() => panes.setPane('details', true)}
          onAddToPlaylist={(id) => void pl.addTracksTo(id, menuPaths)}
          onCreatePlaylist={(name) => pl.createWithTracks(name, menuPaths)}
          onRemoveFromPlaylist={activePlaylist ? () => void pl.removeTracks(menuPaths) : undefined}
          onShowInFileManager={() =>
            void showInFileManager(menuPaths).catch((e) =>
              reportError('Could not open the file manager', e),
            )
          }
          onCopyPath={() =>
            void copyText(menuPaths.join('\n'))
              .then(() => notify(menuPaths.length === 1 ? 'Path copied' : 'Paths copied'))
              .catch((e) => reportError('Could not copy', e))
          }
          onClose={closeTrackMenu}
        />
      )}

      {editingTrack && (
        <MetadataEditor
          track={editingTrack}
          onClose={() => setEditingTrack(null)}
          onSaved={handleTagsSaved}
        />
      )}

      {eqOpen && (
        <Equalizer
          gains={settings.eqGains}
          enabled={settings.eqEnabled}
          onChange={settings.applyEq}
          onClose={() => setEqOpen(false)}
        />
      )}
    </div>
  );
}
