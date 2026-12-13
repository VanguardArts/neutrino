import { useCallback, useEffect, useMemo, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { MediaControlAction, Track } from './types';
import { isTauri } from './tauri';
import { isUnderFolder } from './lib/tracks';
import { cycleMode, modeFromRepeat } from './lib/queue';
import { describeError } from './lib/errors';
import { usePlayback } from './hooks/usePlayback';
import { useLibrary } from './hooks/useLibrary';
import { usePlaylists } from './hooks/usePlaylists';
import { usePersistedSettings } from './hooks/usePersistedSettings';
import { useTheme } from './hooks/useTheme';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useOpenedFiles } from './hooks/useOpenedFiles';
import { useTauriEvent } from './hooks/useTauriEvent';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { PlaylistHeader, TrackList } from './components/TrackList';
import { NowPlaying } from './components/NowPlaying';
import { Transport } from './components/Transport';
import { MetadataEditor } from './MetadataEditor';
import { Equalizer } from './Equalizer';
import { XIcon } from './icons';

/**
 * Composition root: wires the feature hooks (playback, library, playlists,
 * settings, shortcuts, OS integration) to the layout components.
 */
export default function App() {
  const [error, setError] = useState<string | null>(null);
  const reportError = useCallback((context: string, e: unknown) => {
    console.error(`[neutrino] ${context}:`, e);
    setError(describeError(context, e));
  }, []);

  const playback = usePlayback(reportError);
  const library = useLibrary(reportError);
  const pl = usePlaylists(reportError);
  const settings = usePersistedSettings(reportError, {
    folders: library.folders,
    setFolders: library.setFolders,
    mode: playback.mode,
    setMode: playback.setMode,
    volume: playback.player.volume,
    restoreVolume: playback.restoreVolume,
  });
  useTheme(settings.theme, settings.accent);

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

  const { closePlaylist, openPlaylist } = pl;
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
    if (editingTrack) void refreshTrack(editingTrack.path);
  }, [editingTrack, refreshTrack]);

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
        }}
      />

      <div className="flex min-h-0 flex-1">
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
          onCreatePlaylist={pl.create}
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
              />
            </div>
          </div>
        </main>

        <NowPlaying
          track={currentTrack}
          artwork={playback.artwork}
          isPlaying={isPlaying}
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

      {error && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 rounded-md border border-destructive bg-card px-4 py-2 text-xs text-destructive-foreground shadow-lg">
          {error}
          <button onClick={() => setError(null)} className="ml-3" aria-label="Dismiss error">
            <XIcon size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
