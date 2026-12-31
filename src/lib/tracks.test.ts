import { describe, expect, it } from 'vitest';
import type { Track } from '../types';
import {
  DEFAULT_SORT,
  filterTracks,
  folderLabel,
  isUnderFolder,
  mergeTracks,
  moveTracks,
  restoreSort,
  sortTracks,
  toggleSort,
} from './tracks';

const t = (path: string, title: string, artist?: string, extra: Partial<Track> = {}): Track => ({
  path,
  fileName: path.split('/').pop() ?? path,
  title,
  artist,
  durationSecs: 0,
  ...extra,
});

describe('sortTracks', () => {
  const song = (path: string, artist: string, album: string, extra: Partial<Track> = {}) =>
    t(path, `title ${path}`, artist, { album, ...extra });
  const paths = (list: Track[]) => list.map((x) => x.path).join('');

  const library = [
    song('1', 'Beta', 'Two', { trackNumber: 1, discNumber: 2 }),
    song('2', 'Beta', 'Two', { trackNumber: 2 }),
    song('3', 'Beta', 'Two', { trackNumber: 1, discNumber: 1 }),
    song('4', 'alpha', 'Zed', { trackNumber: 10 }),
    song('5', 'Álpha', 'Zed', { trackNumber: 9 }),
    song('6', 'Alpha', 'Abc'),
    t('7', 'untagged'),
  ];

  it('keeps albums together, in disc and track order', () => {
    expect(paths(sortTracks(library))).toBe('6543217');
    expect(paths(sortTracks(library, { key: 'album', descending: false }))).toBe('6321547');
  });

  it('reversed, still plays each album in order, with untagged tracks last', () => {
    expect(paths(sortTracks(library, { key: 'artist', descending: true }))).toBe('3216547');
    expect(paths(sortTracks(library, { key: 'album', descending: true }))).toBe('5432167');
  });

  it('sorts compilations under their album artist', () => {
    const list = [
      song('1', 'Zoe', 'Hits', { albumArtist: 'Various', trackNumber: 1 }),
      song('2', 'Adam', 'Hits', { albumArtist: 'Various', trackNumber: 2 }),
      song('3', 'Uma', 'Solo'),
    ];
    expect(paths(sortTracks(list))).toBe('312');
  });

  it('sorts numbers in titles naturally', () => {
    const list = [t('1', 'Part 10'), t('2', 'part 2')];
    expect(paths(sortTracks(list, { key: 'title', descending: false }))).toBe('21');
  });

  it('does not mutate its input', () => {
    const list = [t('/b', 'b'), t('/a', 'a')];
    sortTracks(list);
    expect(list[0].path).toBe('/b');
  });
});

describe('sort settings', () => {
  it('a second click on a column reverses it', () => {
    const once = toggleSort(DEFAULT_SORT, 'album');
    expect(once).toEqual({ key: 'album', descending: false });
    expect(toggleSort(once, 'album')).toEqual({ key: 'album', descending: true });
    expect(toggleSort(toggleSort(once, 'album'), 'album').descending).toBe(false);
  });
  it('repairs bad values', () => {
    expect(restoreSort({ key: 'color' } as never)).toEqual(DEFAULT_SORT);
    expect(restoreSort(null)).toEqual(DEFAULT_SORT);
    expect(restoreSort({ key: 'title', descending: true })).toEqual({
      key: 'title',
      descending: true,
    });
  });
});

describe('moveTracks', () => {
  const list = [...'abcde'].map((p) => t(p, p));
  const move = (paths: string, at: number) => {
    const r = moveTracks(list, new Set(paths), at);
    return [r.list.map((x) => x.path).join(''), r.before?.path ?? null];
  };
  it('moves up, down, and to the end', () => {
    expect(move('d', 1)).toEqual(['adbce', 'b']);
    expect(move('a', 3)).toEqual(['bcade', 'd']);
    expect(move('ac', 5)).toEqual(['bdeac', null]);
  });
  it('dropping a selection on itself keeps the other tracks in place', () => {
    expect(move('bc', 2)).toEqual(['abcde', 'd']);
  });
});

describe('mergeTracks', () => {
  it('unions by path with incoming entries winning', () => {
    const merged = mergeTracks([t('/a', 'Old'), t('/b', 'B')], [t('/a', 'New'), t('/c', 'C')]);
    expect(merged.map((x) => [x.path, x.title])).toEqual([
      ['/a', 'New'],
      ['/b', 'B'],
      ['/c', 'C'],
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
