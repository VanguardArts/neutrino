import { describe, expect, it } from 'vitest';
import type { Track } from '../types';
import {
  addedMessage,
  dragLabel,
  edgeScrollStep,
  encodeDropTarget,
  exceedsThreshold,
  parseDropTarget,
  tracksForAction,
} from './drag';

const track = (path: string) => ({ path, title: `Title ${path}` }) as Track;
const [a, b, c] = ['a', 'b', 'c'].map(track);

describe('tracksForAction', () => {
  it('uses the whole selection in list order when the track is selected', () => {
    expect(tracksForAction([a, b, c], new Set(['c', 'a']), c)).toEqual([a, c]);
  });
  it('uses only the track when it is not selected', () => {
    expect(tracksForAction([a, b, c], new Set(['a', 'b']), c)).toEqual([c]);
  });
  it('leaves out selected tracks that are no longer shown', () => {
    expect(tracksForAction([a, b], new Set(['a', 'c']), a)).toEqual([a]);
  });
});

describe('drag helpers', () => {
  it('needs a few pixels of movement', () => {
    expect(exceedsThreshold(2, 2)).toBe(false);
    expect(exceedsThreshold(-5, 0)).toBe(true);
  });
  it('labels one or many tracks', () => {
    expect(dragLabel([a])).toBe('Title a');
    expect(dragLabel([a, b])).toBe('2 tracks');
  });
  it('round-trips drop targets and rejects anything else', () => {
    const playlist = { kind: 'playlist', id: '1f-0' } as const;
    expect(parseDropTarget(encodeDropTarget(playlist))).toEqual(playlist);
    expect(parseDropTarget(encodeDropTarget({ kind: 'new' }))).toEqual({ kind: 'new' });
    expect(parseDropTarget('playlist:')).toBeNull();
    expect(parseDropTarget(undefined)).toBeNull();
  });
  it('scrolls only near the edges', () => {
    expect(edgeScrollStep(100, 0, 200)).toBe(0);
    expect(edgeScrollStep(0, 0, 200)).toBe(-10);
    expect(edgeScrollStep(200, 0, 200)).toBe(10);
    expect(edgeScrollStep(250, 0, 200)).toBe(0);
  });
});

describe('addedMessage', () => {
  it('reports added and skipped tracks', () => {
    expect(addedMessage('Mix', 1, 1)).toBe('Added 1 track to Mix');
    expect(addedMessage('Mix', 5, 4)).toBe('Added 4 tracks to Mix (1 already there)');
    expect(addedMessage('Mix', 1, 0)).toBe('Already in Mix');
    expect(addedMessage('Mix', 3, 0)).toBe('All 3 tracks are already in Mix');
  });
});

describe('row targets', () => {
  it('round-trip, and reject anything else', () => {
    expect(encodeDropTarget({ kind: 'row', index: 12 })).toBe('row:12');
    expect(parseDropTarget('row:12')).toEqual({ kind: 'row', index: 12 });
    expect(parseDropTarget('row:')).toBeNull();
    expect(parseDropTarget('row:-1')).toBeNull();
  });
});
