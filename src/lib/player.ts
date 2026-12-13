import type { PlayerState } from '../types';

/** True when two polled states would render identically. */
export function samePlayerState(a: PlayerState, b: PlayerState): boolean {
  return (
    a.path === b.path &&
    a.positionSecs === b.positionSecs &&
    a.durationSecs === b.durationSecs &&
    a.paused === b.paused &&
    a.playing === b.playing &&
    a.volume === b.volume &&
    a.queueDepth === b.queueDepth
  );
}
