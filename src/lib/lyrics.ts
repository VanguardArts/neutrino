export interface LyricsLine {
  /** Seconds from the start, or `null` in lyrics without time stamps. */
  time: number | null;
  text: string;
}

export interface Lyrics {
  synced: boolean;
  lines: LyricsLine[];
}

const STAMP = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const OFFSET = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i;
/** Information about the file, such as `[ar:Someone]`. */
const INFO = /^\s*\[(ar|al|ti|au|by|re|ve|length|tool|la|offset|#)\s*:.*\]\s*$/i;
/** Time stamps of single words, in the "enhanced" format. */
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/**
 * Reads LRC (lines with `[mm:ss.xx]` time stamps) or plain text. Returns `null`
 * if there is nothing to show.
 */
export function parseLyrics(source: string): Lyrics | null {
  const timed: { time: number; text: string }[] = [];
  const plain: string[] = [];
  let offset = 0;

  for (const raw of source.split(/\r\n|\r|\n/)) {
    const shift = OFFSET.exec(raw);
    if (shift) offset = Number(shift[1]) / 1000;

    let rest = raw;
    const times: number[] = [];
    for (let m = STAMP.exec(rest); m; m = STAMP.exec(rest)) {
      times.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3]}`) : 0));
      rest = rest.slice(m[0].length);
    }
    const text = rest.replace(WORD_STAMP, '').replace(/\s+/g, ' ').trim();
    // A line can be sung more than once.
    for (const time of times) timed.push({ time, text });
    if (times.length === 0 && !INFO.test(raw)) plain.push(raw.trim());
  }

  if (timed.length > 0) {
    // A positive offset shows the lyrics sooner.
    const lines = timed.map((l) => ({ ...l, time: Math.max(0, l.time - offset) }));
    return { synced: true, lines: lines.sort((a, b) => a.time - b.time) };
  }
  while (plain.length > 0 && !plain[0]) plain.shift();
  while (plain.length > 0 && !plain[plain.length - 1]) plain.pop();
  if (plain.length === 0) return null;
  return { synced: false, lines: plain.map((text) => ({ time: null, text })) };
}

/** The line being sung at `secs`, or -1 before the first. */
export function lineAt(lyrics: Lyrics, secs: number): number {
  if (!lyrics.synced) return -1;
  let low = 0;
  let high = lyrics.lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((lyrics.lines[mid].time ?? 0) <= secs) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}
