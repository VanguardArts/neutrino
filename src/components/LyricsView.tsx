import { useEffect, useMemo, useRef, useState } from 'react';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { lineAt, parseLyrics } from '../lib/lyrics';
import { trackLyrics } from '../tauri';
import { LyricsIcon } from '../icons';

/** After scrolling by hand, how long to wait before following the song again. */
const FOLLOW_AGAIN_MS = 5000;

/**
 * The lyrics of a track, from its tags or an `.lrc` file next to it. With time
 * stamps, the current line is highlighted and a click jumps to a line.
 */
export function LyricsView({
  path,
  positionSecs,
  onSeek,
}: {
  path: string;
  positionSecs: number;
  onSeek: (secs: number) => void;
}) {
  const [loaded, setLoaded] = useState<{ path: string; text: string | null } | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const scrolledAt = useRef(0);

  useEffect(() => {
    let cancelled = false;
    trackLyrics(path)
      .catch((e) => {
        console.warn('[neutrino] lyrics unavailable:', e);
        return null;
      })
      .then((text) => {
        if (cancelled) return;
        setLoaded({ path, text });
        scrolledAt.current = 0;
        scrollerRef.current?.scrollTo({ top: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const text = loaded?.path === path ? loaded.text : null;
  const lyrics = useMemo(() => (text ? parseLyrics(text) : null), [text]);
  // The position arrives twice a second; look half a step ahead.
  const current = lyrics ? lineAt(lyrics, positionSecs + 0.25) : -1;

  useEffect(() => {
    const el = scrollerRef.current;
    const line = currentRef.current;
    if (!el || !line || Date.now() - scrolledAt.current < FOLLOW_AGAIN_MS) return;
    el.scrollTo({
      top: line.offsetTop - (el.clientHeight - line.offsetHeight) / 2,
      behavior: 'smooth',
    });
  }, [current, lyrics]);

  if (loaded?.path !== path) return <div className="min-h-0 flex-1" />;
  if (!lyrics) {
    return (
      <Empty
        className="h-auto min-h-0 flex-1 p-4"
        icon={<LyricsIcon size={28} />}
        title="No lyrics"
        description="Neutrino shows lyrics from the file's tags, or an .lrc file with the same name next to it."
      />
    );
  }

  const byHand = () => {
    scrolledAt.current = Date.now();
  };
  return (
    <div
      ref={scrollerRef}
      onWheel={byHand}
      onTouchMove={byHand}
      className="relative min-h-0 w-full flex-1 overflow-y-auto py-2 text-center text-sm"
    >
      {lyrics.lines.map(({ time, text }, i) =>
        time === null ? (
          <p key={i} className="min-h-5 py-0.5">
            {text}
          </p>
        ) : (
          <button
            key={i}
            ref={i === current ? currentRef : undefined}
            onClick={() => {
              scrolledAt.current = 0;
              onSeek(time);
            }}
            aria-current={i === current ? 'true' : undefined}
            className={cn(
              'block min-h-5 w-full py-1 transition-colors hover:text-foreground',
              i === current ? 'font-medium text-primary' : 'text-muted-foreground',
            )}
          >
            {text || '♪'}
          </button>
        ),
      )}
    </div>
  );
}
