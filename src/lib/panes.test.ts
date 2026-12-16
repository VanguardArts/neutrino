import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PANEL,
  DIVIDER,
  MIN_DETAILS,
  MIN_NOW_PLAYING,
  fitsBoth,
  restorePanel,
  splitAt,
  topHeight,
  visiblePanes,
} from './panes';

const both = { nowPlaying: true, details: true };

describe('restorePanel', () => {
  it('shows both panes by default and repairs bad values', () => {
    expect(restorePanel(undefined)).toEqual(DEFAULT_PANEL);
    expect(restorePanel(null)).toEqual(DEFAULT_PANEL);
    expect(restorePanel({ split: 7, details: false })).toEqual({
      nowPlaying: true,
      details: false,
      split: 0.6,
    });
    expect(restorePanel({ split: 0.3 }).split).toBe(0.3);
  });
});

describe('visiblePanes', () => {
  it('shows what is switched on when there is room', () => {
    expect(visiblePanes(both, true, 'nowPlaying')).toEqual(both);
  });
  it('shows one pane when both do not fit', () => {
    expect(visiblePanes(both, false, 'nowPlaying')).toEqual({ nowPlaying: true, details: false });
    expect(visiblePanes(both, false, 'details')).toEqual({ nowPlaying: false, details: true });
  });
  it('always has room for a single pane', () => {
    const one = { nowPlaying: false, details: true };
    expect(visiblePanes(one, false, 'nowPlaying')).toEqual(one);
  });
});

describe('split', () => {
  const total = 609;
  it('divides the height and keeps the minimums', () => {
    expect(topHeight(0.6, total)).toBe(360);
    expect(topHeight(0.01, total)).toBe(MIN_NOW_PLAYING);
    expect(topHeight(0.99, total)).toBe(total - DIVIDER - MIN_DETAILS);
  });
  it('round-trips a divider position', () => {
    expect(topHeight(splitAt(300, total), total)).toBe(300);
    expect(topHeight(splitAt(0, total), total)).toBe(MIN_NOW_PLAYING);
  });
  it('knows when both fit', () => {
    expect(fitsBoth(MIN_NOW_PLAYING + DIVIDER + MIN_DETAILS)).toBe(true);
    expect(fitsBoth(300)).toBe(false);
  });
});
