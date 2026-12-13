import { describe, expect, it } from 'vitest';
import { formatSeekStep, formatTime } from './format';

describe('formatTime', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(5.9)).toBe('0:05');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3600)).toBe('1:00:00');
    expect(formatTime(3725)).toBe('1:02:05');
  });
  it('treats invalid input as zero', () => {
    expect(formatTime(-3)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

describe('formatSeekStep', () => {
  it('uses milliseconds below one second', () => {
    expect(formatSeekStep(0.25)).toBe('250 ms');
    expect(formatSeekStep(1)).toBe('1s');
    expect(formatSeekStep(15)).toBe('15s');
  });
});
