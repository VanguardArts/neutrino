import { describe, expect, it } from 'vitest';
import { placeMenu } from './menu';

const size = { width: 200, height: 100 };
const viewport = { width: 1000, height: 600 };

describe('placeMenu', () => {
  it('opens to the right of the anchor', () => {
    expect(placeMenu({ left: 50, right: 250, top: 40 }, size, viewport)).toEqual({ x: 250, y: 40 });
  });
  it('flips to the left when there is no room on the right', () => {
    expect(placeMenu({ left: 700, right: 900, top: 40 }, size, viewport)).toEqual({
      x: 500,
      y: 40,
    });
  });
  it('stays inside the window', () => {
    expect(placeMenu({ left: 10, right: 990, top: 590 }, size, viewport)).toEqual({
      x: 792,
      y: 492,
    });
    expect(placeMenu({ left: -5, right: -5, top: -5 }, size, viewport)).toEqual({ x: 8, y: 8 });
  });
});
