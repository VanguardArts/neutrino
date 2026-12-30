import { expect, it } from 'vitest';
import type { Track } from '../types';
import { commonValue, invalidChange } from './tagChanges';

const t = (extra: Partial<Track>) => ({ path: '/', ...extra }) as Track;

it('commonValue tells shared, different, and unknown values apart', () => {
  const tracks = [t({ artist: 'A', year: 2000 }), t({ artist: 'B', year: 2000 })];
  expect(commonValue(tracks, 'year')).toBe('2000');
  expect(commonValue(tracks, 'artist')).toBeNull();
  expect(commonValue(tracks, 'album')).toBe('');
  expect(commonValue(tracks, 'composer')).toBeNull();
});

it('invalidChange catches numbers the file cannot hold', () => {
  expect(invalidChange({ year: 'soon' })).toMatch(/year/);
  expect(invalidChange({ disc: '1/x' })).toMatch(/disc/);
  expect(invalidChange({ year: '', disc: '1 / 2', genre: 'x' })).toBeNull();
});
