import { describe, expect, it } from 'vitest';
import { formatMegabytes, progressFraction, releaseNotes } from './updater';

describe('updater helpers', () => {
  it('computes bounded progress', () => {
    expect(progressFraction(50, 100)).toBe(0.5);
    expect(progressFraction(150, 100)).toBe(1);
    expect(progressFraction(10, undefined)).toBeNull();
    expect(progressFraction(10, 0)).toBeNull();
  });
  it('formats sizes', () => {
    expect(formatMegabytes(4.25 * 1024 * 1024)).toBe('4.3 MB');
  });
  it('trims long notes', () => {
    expect(releaseNotes(undefined)).toBe('');
    expect(releaseNotes('  hi  ')).toBe('hi');
    expect(releaseNotes('a'.repeat(20), 5)).toBe('aaaaa…');
  });
});
