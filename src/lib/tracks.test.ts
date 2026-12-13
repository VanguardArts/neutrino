import { describe, expect, it } from 'vitest';
import type { Track } from '../types';
import { filterTracks, folderLabel, isUnderFolder, mergeTracks, sortTracks } from './tracks';

const t = (path: string, title: string, artist?: string, extra: Partial<Track> = {}): Track => ({
  path,
  fileName: path.split('/').pop() ?? path,
  title,
  artist,
  durationSecs: 0,
  ...extra,
});

describe('sortTracks', () => {
  it('orders by artist, then title, then path, case-insensitively', () => {
    const list = [
      t('/3', 'b', 'Zed'),
      t('/2', 'B', 'alpha'),
      t('/1', 'a', 'Alpha'),
      t('/0', 'a', 'alpha'),
      t('/9', 'x'),
    ];
    expect(sortTracks(list).map((x) => x.path)).toEqual(['/9', '/0', '/1', '/2', '/3']);
  });

  it('does not mutate its input', () => {
    const list = [t('/b', 'b'), t('/a', 'a')];
    sortTracks(list);
    expect(list[0].path).toBe('/b');
  });
});

describe('mergeTracks', () => {
  it('unions by path with incoming entries winning', () => {
    const merged = mergeTracks([t('/a', 'Old'), t('/b', 'B')], [t('/a', 'New'), t('/c', 'C')]);
    expect(merged.map((x) => [x.path, x.title])).toEqual([
      ['/b', 'B'],
      ['/c', 'C'],
      ['/a', 'New'],
    ]);
  });
});

describe('isUnderFolder', () => {
  it('matches only whole path components', () => {
    expect(isUnderFolder('/music/a.mp3', '/music')).toBe(true);
    expect(isUnderFolder('/music/a.mp3', '/music/')).toBe(true);
    expect(isUnderFolder('/music-old/a.mp3', '/music')).toBe(false);
    expect(isUnderFolder('/music', '/music')).toBe(false);
  });

  it('handles Windows separators', () => {
    expect(isUnderFolder('C:\\Music\\x.flac', 'C:\\Music')).toBe(true);
    expect(isUnderFolder('C:\\Music\\x.flac', 'C:\\Music\\')).toBe(true);
    expect(isUnderFolder('C:\\Musicals\\x.flac', 'C:\\Music')).toBe(false);
  });
});

describe('filterTracks', () => {
  const list = [
    t('/a/one.mp3', 'One', 'Björk', { album: 'Debut' }),
    t('/a/two.mp3', 'Two', null as unknown as undefined),
  ];
  it('returns the same array for an empty query', () => {
    expect(filterTracks(list, '   ')).toBe(list);
  });
  it('matches title, artist, album, and file name', () => {
    expect(filterTracks(list, 'björk')).toHaveLength(1);
    expect(filterTracks(list, 'DEBUT')).toHaveLength(1);
    expect(filterTracks(list, 'two.mp3')).toHaveLength(1);
    expect(filterTracks(list, '.mp3')).toHaveLength(2);
    expect(filterTracks(list, 'nope')).toHaveLength(0);
  });
});

describe('folderLabel', () => {
  it('shows the last component', () => {
    expect(folderLabel('/home/me/Music')).toBe('Music');
    expect(folderLabel('C:\\Users\\me\\Music')).toBe('Music');
    expect(folderLabel('/')).toBe('/');
  });
});
