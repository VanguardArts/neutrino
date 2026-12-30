import { describe, expect, it } from 'vitest';
import { gapAt, scrollToRow, visibleRange } from './rows';

describe('visibleRange', () => {
  it('covers the view and a few rows around it', () => {
    expect(visibleRange(1000, 200, 10_000, 50, 2)).toEqual({ start: 18, end: 26 });
  });
  it('stays within the list', () => {
    expect(visibleRange(0, 200, 3, 50)).toEqual({ start: 0, end: 3 });
    expect(visibleRange(0, 200, 0, 50)).toEqual({ start: 0, end: 0 });
    // Scrolled far down when a search leaves only a few rows.
    const { start, end } = visibleRange(9000, 200, 3, 50);
    expect(start).toBeLessThanOrEqual(end);
    expect(end).toBe(3);
  });
});

describe('gapAt', () => {
  it('picks the nearest gap', () => {
    expect([0, 24, 26, 74, 76, 9999, -5].map((y) => gapAt(y, 4, 50))).toEqual([
      0, 0, 1, 1, 2, 4, 0,
    ]);
  });
});

describe('scrollToRow', () => {
  it('moves only as far as needed', () => {
    expect(scrollToRow(5, 200, 300, 50)).toBe(200);
    expect(scrollToRow(1, 200, 300, 50)).toBe(50);
    expect(scrollToRow(12, 200, 300, 50)).toBe(350);
    expect(scrollToRow(12, 200, 300, 50, 30)).toBe(380);
  });
});
