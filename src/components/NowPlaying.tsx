import { Button } from '../ui/button';
import { Empty } from '../ui/empty';
import { cn } from '../lib/utils';
import { FRAME_VIEWS, VISUALIZER_STYLES, type FrameView } from '../lib/constants';
import type { Track } from '../types';
import { Visualizer, type VisualizerStyle } from '../Visualizer';
import { LyricsView } from './LyricsView';
import { ListMusicIcon, MusicNoteIcon, TagIcon, XIcon } from '../icons';

interface NowPlayingProps {
  track: Track | null;
  artwork: string | null;
  isPlaying: boolean;
  positionSecs: number;
  onSeek: (secs: number) => void;
  frameView: FrameView;
  onFrameView: (v: FrameView) => void;
  visualizerStyle: VisualizerStyle;
  onVisualizerStyle: (s: VisualizerStyle) => void;
  onEditTags: (track: Track) => void;
  onClose: () => void;
}

/**
 * Artwork, visualizer, or lyrics, title/artist/album, and "Edit tags". The picture
 * shrinks to whatever height its pane has left.
 */
export function NowPlaying(props: NowPlayingProps) {
  const { track, artwork, isPlaying, frameView, visualizerStyle, onEditTags } = props;

  return (
    <section aria-label="Now playing" className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3">
        {track ? (
          <div className="grid flex-1 grid-cols-3 rounded-md bg-secondary p-0.5">
            {FRAME_VIEWS.map((v) => (
              <button
                key={v.id}
                onClick={() => props.onFrameView(v.id)}
                aria-pressed={frameView === v.id}
                className={cn(
                  'rounded px-1 py-0.5 text-xs capitalize transition-colors',
                  frameView === v.id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="caption flex-1">Now playing</div>
        )}
        <button
          onClick={props.onClose}
          className="rounded p-1 text-muted-foreground hover:text-foreground"
          aria-label="Hide Now playing"
          title="Hide Now playing"
        >
          <XIcon size={14} />
        </button>
      </div>

      {track ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-3">
          {frameView === 'lyrics' ? (
            <LyricsView path={track.path} positionSecs={props.positionSecs} onSeek={props.onSeek} />
          ) : (
            <>
              {/* As tall as the pane is wide, less if there is no room; the square
              inside fits both dimensions. */}
              <div className="flex min-h-0 w-full shrink basis-60 items-center justify-center [container-type:size]">
                <div className="@container relative aspect-square w-[min(100cqw,100cqh)] overflow-hidden rounded-md border bg-card">
                  {frameView === 'artwork' ? (
                    artwork ? (
                      <img src={artwork} alt={track.title} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-secondary">
                        <MusicNoteIcon className="h-1/4 w-1/4 text-muted-foreground" />
                      </div>
                    )
                  ) : (
                    <>
                      <Visualizer style={visualizerStyle} live={isPlaying} artwork={artwork} />
                      <div className="pointer-events-none absolute inset-x-0 top-0 hidden justify-center p-2 @[13rem]:flex">
                        <div className="pointer-events-auto flex overflow-hidden rounded-md border bg-background/70 backdrop-blur-sm">
                          {VISUALIZER_STYLES.map((s) => (
                            <button
                              key={s.id}
                              onClick={() => props.onVisualizerStyle(s.id)}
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
            </>
          )}

          <div className="mt-3 w-full shrink-0 text-center">
            <div className="truncate text-base font-medium">{track.title}</div>
            <div className="truncate text-sm text-muted-foreground">
              {track.artist ?? 'Unknown artist'}
            </div>
            {track.album && (
              <div className="truncate text-xs text-muted-foreground">{track.album}</div>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onEditTags(track)}
            className="mt-1 shrink-0"
          >
            <TagIcon size={14} />
            Edit tags
          </Button>
        </div>
      ) : (
        <Empty
          className="h-auto min-h-0 flex-1 p-4"
          icon={<ListMusicIcon size={32} />}
          title="Nothing playing"
          description="Pick a track to start listening."
        />
      )}
    </section>
  );
}
