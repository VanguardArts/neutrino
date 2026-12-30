import { describe, expect, it } from 'vitest';
import type { Track } from '../types';
import { albumFolder, filterGroups, groupAlbums, groupArtists, restoreBrowseMode } from './albums';

const t = (path: string, extra: Partial<Track> = {}): Track =>
  ({ path, fileName: path, title: path, durationSecs: 1, ...extra }) as Track;

describe('groupAlbums', () => {
  it('keeps albums of the same name by different artists apart', () => {
    const groups = groupAlbums([
      t('/a/1', { album: 'Greatest Hits', artist: 'Abba' }),
      t('/q/1', { album: 'Greatest Hits', artist: 'Queen' }),
      t('/q/2', { album: 'greatest hits', artist: 'Queen' }),
    ]);
    expect(groups.map((g) => [g.subtitle, g.tracks.length])).toEqual([
      ['Abba', 1],
      ['Queen', 2],
    ]);
  });

  it('joins discs in their own folders, and plays them in order', () => {
    const [album, ...rest] = groupAlbums([
      t('/x/CD2/1', { album: 'X', artist: 'A', discNumber: 2, trackNumber: 1 }),
      t('/x/CD1/2', { album: 'X', artist: 'A', discNumber: 1, trackNumber: 2 }),
      t('/x/CD1/1', { album: 'X', artist: 'A', discNumber: 1, trackNumber: 1 }),
    ]);
    expect(rest).toEqual([]);
    expect(album.tracks.map((x) => x.path)).toEqual(['/x/CD1/1', '/x/CD1/2', '/x/CD2/1']);
  });

  it('shows a compilation once, whatever folders it is in', () => {
    const groups = groupAlbums([
      t('/1/a', { album: 'Mix', artist: 'A', albumArtist: 'Various' }),
      t('/2/b', { album: 'Mix', artist: 'B', albumArtist: 'Various' }),
      t('/3/c', { album: 'Tape', artist: 'A' }),
      t('/3/d', { album: 'Tape', artist: 'B' }),
    ]);
    expect(groups.map((g) => [g.title, g.subtitle])).toEqual([
      ['Mix', 'Various'],
      ['Tape', 'Various artists'],
    ]);
  });

  it('puts tracks without an album last', () => {
    const groups = groupAlbums([t('/1'), t('/2', { album: 'Zebra' }), t('/3', { album: ' ' })]);
    expect(groups.map((g) => [g.title, g.tracks.length])).toEqual([
      ['Zebra', 1],
      ['No album', 2],
    ]);
  });
});

describe('groupArtists', () => {
  it('groups by album artist, else artist, ignoring case', () => {
    const groups = groupArtists([
      t('/1', { artist: 'beck', album: 'One' }),
      t('/2', { artist: 'Beck feat. X', albumArtist: 'Beck', album: 'Two' }),
      t('/3'),
      t('/4', { artist: 'Air' }),
    ]);
    expect(groups.map((g) => [g.title.toLowerCase(), g.subtitle, g.tracks.length])).toEqual([
      ['air', '', 1],
      ['beck', '2 albums', 2],
      ['unknown artist', '', 1],
    ]);
  });
});

describe('albumFolder', () => {
  it('strips only disc folders', () => {
    expect(albumFolder('/m/X/Disc 1/a.mp3')).toBe('/m/X');
    expect(albumFolder('C:\\m\\X\\CD02\\a.mp3')).toBe('C:/m/X');
    expect(albumFolder('/m/Discovery/a.mp3')).toBe('/m/Discovery');
  });
});

it('filterGroups keeps whole groups with a matching track', () => {
  const groups = groupAlbums([
    t('/a/1', { album: 'A', title: 'Needle' }),
    t('/a/2', { album: 'A' }),
    t('/b/1', { album: 'B' }),
  ]);
  const found = filterGroups(groups, 'needle');
  expect(found.map((g) => g.tracks.length)).toEqual([2]);
  expect(filterGroups(groups, ' ')).toBe(groups);
});

it('restoreBrowseMode repairs bad values', () => {
  expect(restoreBrowseMode('albums')).toBe('albums');
  expect(restoreBrowseMode('genres')).toBe('tracks');
});
