export interface Track {
  path: string;
  fileName: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  year?: number | null;
  trackNumber?: number | null;
  durationSecs: number;
}

export interface PlayerState {
  path: string | null;
  positionSecs: number;
  durationSecs: number;
  paused: boolean;
  playing: boolean;
  volume: number;
}

export type PlaybackMode = 'normal' | 'shuffle' | 'repeat' | 'repeat-one';

export interface PersistedLibrary {
  version: number;
  folders: string[];
  mode: PlaybackMode;
  volume: number;
}
