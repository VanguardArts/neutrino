/** The two halves of the right panel. */
export type PaneId = 'nowPlaying' | 'details';

/** Which panes are switched on. */
export type PaneToggles = Record<PaneId, boolean>;

/** Persisted right-panel layout. */
export interface PanelSettings extends PaneToggles {
  /** Now playing's share of the height, 0–1. */
  split: number;
}

export const DEFAULT_SPLIT = 0.6;
export const DEFAULT_PANEL: PanelSettings = {
  nowPlaying: true,
  details: true,
  split: DEFAULT_SPLIT,
};

/** Minimum heights in pixels, and the height of the divider between them. */
export const MIN_NOW_PLAYING = 210;
export const MIN_DETAILS = 130;
export const DIVIDER = 9;

/** Validates a saved layout, field by field. */
export function restorePanel(saved: Partial<PanelSettings> | null | undefined): PanelSettings {
  const split = saved?.split;
  return {
    nowPlaying: saved?.nowPlaying !== false,
    details: saved?.details !== false,
    split: typeof split === 'number' && split > 0 && split < 1 ? split : DEFAULT_SPLIT,
  };
}

/** Whether a panel `total` pixels high has room for both panes. */
export function fitsBoth(total: number): boolean {
  return total >= MIN_NOW_PLAYING + DIVIDER + MIN_DETAILS;
}

/**
 * The panes actually shown. When both are on but do not fit, only `preferred`
 * is: Now playing, unless the user just asked for the details.
 */
export function visiblePanes(on: PaneToggles, fits: boolean, preferred: PaneId): PaneToggles {
  if (fits || !on.nowPlaying || !on.details) {
    return { nowPlaying: on.nowPlaying, details: on.details };
  }
  return { nowPlaying: preferred === 'nowPlaying', details: preferred === 'details' };
}

/** Height of the Now playing pane, respecting both minimum heights. */
export function topHeight(split: number, total: number): number {
  return clampTop(Math.round((total - DIVIDER) * split), total);
}

/** The split that puts the divider `top` pixels down, within the minimums. */
export function splitAt(top: number, total: number): number {
  return clampTop(top, total) / (total - DIVIDER);
}

function clampTop(top: number, total: number): number {
  return Math.max(MIN_NOW_PLAYING, Math.min(top, total - DIVIDER - MIN_DETAILS));
}
