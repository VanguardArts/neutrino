import type { VisualizerStyle } from '../Visualizer';

export const COLLECTION = 'neutrino';
export const LIBRARY_KEY = 'library';

/**
 * Audio extensions used for the playlist file-picker filter (mirrors the Rust
 * side's `paths::AUDIO_EXTENSIONS`).
 */
export const AUDIO_EXTENSIONS = [
  'mp3',
  'flac',
  'ogg',
  'oga',
  'opus',
  'm4a',
  'mp4',
  'm4b',
  'aac',
  'wav',
  'aif',
  'aiff',
  'wv',
  'ape',
  'caf',
];

export type Theme = 'system' | 'dark' | 'light';

/**
 * Accent palette. Each hue supplies a light-mode and dark-mode primary so the
 * filled buttons/active states keep contrast in both themes.
 */
export const ACCENTS = {
  violet: { light: 'oklch(0.52 0.15 284)', dark: 'oklch(0.72 0.13 284)' },
  blue: { light: 'oklch(0.5 0.16 255)', dark: 'oklch(0.7 0.15 255)' },
  cyan: { light: 'oklch(0.52 0.13 200)', dark: 'oklch(0.72 0.13 200)' },
  emerald: { light: 'oklch(0.5 0.13 160)', dark: 'oklch(0.7 0.13 160)' },
  rose: { light: 'oklch(0.52 0.18 12)', dark: 'oklch(0.7 0.16 12)' },
} as const;

export type Accent = keyof typeof ACCENTS;
export const ACCENT_LIST: Accent[] = ['violet', 'blue', 'cyan', 'emerald', 'rose'];

/** Ready-to-use seek steps (seconds) shown as quick-pick chips. */
export const SEEK_PRESET_SECS = [1, 2, 3, 4, 5, 10, 15, 30];

export type FrameView = 'artwork' | 'visualizer' | 'lyrics';
export const FRAME_VIEWS: { id: FrameView; label: string }[] = [
  { id: 'artwork', label: 'Artwork' },
  { id: 'visualizer', label: 'Visualizer' },
  { id: 'lyrics', label: 'Lyrics' },
];

export const VISUALIZER_STYLES: { id: VisualizerStyle; label: string }[] = [
  { id: 'halo', label: 'Halo' },
  { id: 'oscilloscope', label: 'Oscilloscope' },
  { id: 'spectrum', label: 'Spectrum' },
];

export const EQ_BAND_COUNT = 10;
