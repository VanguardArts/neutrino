import { describe, expect, it } from 'vitest';
import { cycleMode, modeFromRepeat, nextIndex, prerollIndex, prevIndex } from './queue';

/** A deterministic RNG yielding the given values in order, then repeating the last. */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

describe('prerollIndex', () => {
  it('advances in normal mode and stops at the end', () => {
    expect(prerollIndex(3, 0, 'normal')).toBe(1);
    expect(prerollIndex(3, 2, 'normal')).toBeNull();
  });
  it('wraps in repeat mode', () => {
    expect(prerollIndex(3, 2, 'repeat')).toBe(0);
  });
  it('repeats the same track in repeat-one', () => {
    expect(prerollIndex(3, 1, 'repeat-one')).toBe(1);
  });
  it('never picks the current track in shuffle', () => {
    // First draw lands on the current track (index 1), second on 2.
    expect(prerollIndex(3, 1, 'shuffle', seq(0.4, 0.9))).toBe(2);
  });
  it('treats a single-track shuffle like normal', () => {
    expect(prerollIndex(1, 0, 'shuffle')).toBeNull();
  });
  it('rejects out-of-range input', () => {
    expect(prerollIndex(0, 0, 'normal')).toBeNull();
    expect(prerollIndex(3, -1, 'normal')).toBeNull();
    expect(prerollIndex(3, 3, 'repeat')).toBeNull();
  });
});

describe('nextIndex', () => {
  it('starts at the top when nothing is current', () => {
    expect(nextIndex(5, -1, 'shuffle')).toBe(0);
  });
  it('does not pin to the current track in repeat-one', () => {
    expect(nextIndex(3, 1, 'repeat-one')).toBe(2);
    expect(nextIndex(3, 2, 'repeat-one')).toBeNull();
  });
  it('wraps only in repeat mode', () => {
    expect(nextIndex(3, 2, 'repeat')).toBe(0);
    expect(nextIndex(3, 2, 'normal')).toBeNull();
  });
  it('shuffles to a different track', () => {
    expect(nextIndex(4, 0, 'shuffle', seq(0.1, 0.6))).toBe(2);
  });
  it('is a no-op on an empty queue', () => {
    expect(nextIndex(0, -1, 'normal')).toBeNull();
  });
});

describe('prevIndex', () => {
  it('steps back and wraps from the first track to the last', () => {
    expect(prevIndex(3, 2)).toBe(1);
    expect(prevIndex(3, 0)).toBe(2);
    expect(prevIndex(3, -1)).toBe(2);
    expect(prevIndex(0, 0)).toBeNull();
  });
});

describe('mode helpers', () => {
  it('cycles normal → shuffle → repeat → repeat-one → normal', () => {
    expect(cycleMode('normal')).toBe('shuffle');
    expect(cycleMode('shuffle')).toBe('repeat');
    expect(cycleMode('repeat')).toBe('repeat-one');
    expect(cycleMode('repeat-one')).toBe('normal');
  });
  it('maps OS repeat values', () => {
    expect(modeFromRepeat('one')).toBe('repeat-one');
    expect(modeFromRepeat('all')).toBe('repeat');
    expect(modeFromRepeat('off')).toBe('normal');
  });
});
