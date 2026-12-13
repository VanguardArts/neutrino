import { describe, expect, it } from 'vitest';
import type { PlayerState } from '../types';
import { samePlayerState } from './player';

const base: PlayerState = {
  path: '/a.mp3',
  positionSecs: 1,
  durationSecs: 10,
  paused: false,
  playing: true,
  volume: 0.5,
  queueDepth: 1,
};

describe('samePlayerState', () => {
  it('is true for equal fields in different objects', () => {
    expect(samePlayerState(base, { ...base })).toBe(true);
  });
  it('detects any changed field', () => {
    for (const [k, v] of Object.entries({
      path: null,
      positionSecs: 1.5,
      durationSecs: 11,
      paused: true,
      playing: false,
      volume: 0.6,
      queueDepth: 0,
    })) {
      expect(samePlayerState(base, { ...base, [k]: v })).toBe(false);
    }
  });
});
