import { describe, expect, it } from 'vitest';
import { lineAt, parseLyrics } from './lyrics';

describe('parseLyrics', () => {
  it('reads time stamps, repeats, and word stamps', () => {
    const lyrics = parseLyrics(
      '[ar:Someone]\r\n[00:10.50]One\r\n[00:20][01:05.250] <00:20.1>Two <00:20.9>words\n[00:15.00]\n',
    );
    expect(lyrics).toEqual({
      synced: true,
      lines: [
        { time: 10.5, text: 'One' },
        { time: 15, text: '' },
        { time: 20, text: 'Two words' },
        { time: 65.25, text: 'Two words' },
      ],
    });
  });

  it('applies the offset', () => {
    expect(parseLyrics('[offset:+500]\n[00:02.00]a\n[00:00.10]b')?.lines).toEqual([
      { time: 0, text: 'b' },
      { time: 1.5, text: 'a' },
    ]);
  });

  it('keeps plain text, with its verses and bracketed notes', () => {
    const lyrics = parseLyrics('\n[Chorus: twice]\nla\n\nla la\n\n');
    expect(lyrics?.synced).toBe(false);
    expect(lyrics?.lines.map((l) => l.text)).toEqual(['[Chorus: twice]', 'la', '', 'la la']);
  });

  it('returns null when there is nothing to show', () => {
    expect(parseLyrics(' \n\n')).toBeNull();
    expect(parseLyrics('[ti:Title]\n[length: 3:20]')).toBeNull();
  });
});

it('lineAt finds the current line', () => {
  const lyrics = parseLyrics('[00:01]a\n[00:02]b\n[00:03]c')!;
  expect([0, 1, 1.9, 2, 99].map((s) => lineAt(lyrics, s))).toEqual([-1, 0, 0, 1, 2]);
  expect(lineAt(parseLyrics('plain')!, 5)).toBe(-1);
});
