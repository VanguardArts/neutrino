import { useState } from 'react';
import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { FRAME_VIEWS, VISUALIZER_STYLES, type FrameView } from '../lib/constants';
import type { Track } from '../types';
import { Visualizer, type VisualizerStyle } from '../Visualizer';
import { ListMusicIcon, MusicNoteIcon, TagIcon } from '../icons';

interface NowPlayingProps {
  track: Track | null;
  artwork: string | null;
  isPlaying: boolean;
  onEditTags: (track: Track) => void;
}

/** Right-hand panel: artwork or visualizer, title/artist/album, "Edit tags". */
export function NowPlaying({ track, artwork, isPlaying, onEditTags }: NowPlayingProps) {
  const [frameView, setFrameView] = useState<FrameView>('artwork');
  const [visualizerStyle, setVisualizerStyle] = useState<VisualizerStyle>('halo');

  return (
    <aside className="hidden w-72 shrink-0 flex-col items-center justify-center border-l p-6 lg:flex">
      {track ? (
        <>
          <div className="w-full">
            <div className="mb-3 grid grid-cols-2 rounded-md bg-secondary p-0.5">
              {FRAME_VIEWS.map((v) => (
                <button
                  key={v.id}
                  onClick={() => setFrameView(v.id)}
                  aria-pressed={frameView === v.id}
                  className={cn(
                    'rounded px-1 py-1 text-xs capitalize transition-colors',
                    frameView === v.id
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {v.label}
                </button>
              ))}
            </div>

            <div className="relative aspect-square w-full overflow-hidden rounded-md border bg-card">
              {frameView === 'artwork' ? (
                artwork ? (
                  <img src={artwork} alt={track.title} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-secondary">
                    <MusicNoteIcon size={64} className="text-muted-foreground" />
                  </div>
                )
              ) : (
                <>
                  <Visualizer style={visualizerStyle} live={isPlaying} artwork={artwork} />
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
                    <div className="pointer-events-auto flex overflow-hidden rounded-md border bg-background/70 backdrop-blur-sm">
                      {VISUALIZER_STYLES.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => setVisualizerStyle(s.id)}
                          aria-pressed={visualizerStyle === s.id}
                          className={cn(
                            'px-2 py-1 text-[0.6rem] uppercase tracking-wide transition-colors',
                            visualizerStyle === s.id
                              ? 'bg-primary/20 text-primary'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="mt-5 w-full text-center">
            <div className="truncate text-base font-medium">{track.title}</div>
            <div className="mt-0.5 truncate text-sm text-muted-foreground">
              {track.artist ?? 'Unknown artist'}
            </div>
            {track.album && (
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{track.album}</div>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={() => onEditTags(track)} className="mt-3">
            <TagIcon size={14} />
            Edit tags
          </Button>
        </>
      ) : (
        <Empty
          icon={<ListMusicIcon size={32} />}
          title="Nothing playing"
          description="Pick a track to start listening."
        />
      )}
    </aside>
  );
}
