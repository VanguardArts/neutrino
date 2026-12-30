import { trackCover } from '../tauri';

/** Decoding pictures is heavy, so only a few are requested at a time. */
const MAX_ACTIVE = 4;
/** Thumbnails to keep, at a few tens of kilobytes each. */
const MAX_KEPT = 600;

const kept = new Map<string, string | null>();
interface Waiting {
  path: string;
  done: (cover: string | null) => void;
}
let waiting: Waiting[] = [];
let active = 0;

function pump() {
  while (active < MAX_ACTIVE) {
    // The newest first: those are in view while scrolling fast.
    const next = waiting.pop();
    if (!next) return;
    const { path, done } = next;
    if (kept.has(path)) {
      done(kept.get(path) ?? null);
      continue;
    }
    active += 1;
    trackCover(path)
      .catch(() => null)
      .then((cover) => {
        kept.set(path, cover);
        if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
        active -= 1;
        done(cover);
        pump();
      });
  }
}

/** The thumbnail of a track, if it has been loaded before. */
export function keptCover(path: string): string | null {
  return kept.get(path) ?? null;
}

/** Loads a thumbnail. Returns a function that gives up on it. */
export function loadCover(path: string, done: (cover: string | null) => void): () => void {
  let cancelled = false;
  const entry: Waiting = {
    path,
    done: (cover) => {
      if (!cancelled) done(cover);
    },
  };
  waiting.push(entry);
  pump();
  return () => {
    cancelled = true;
    waiting = waiting.filter((w) => w !== entry);
  };
}
