import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { cn } from '../lib/utils';
import { DEFAULT_SPLIT, DIVIDER, splitAt, topHeight } from '../lib/panes';
import type { PaneId, PaneToggles } from '../lib/panes';
import type { FrameView } from '../lib/constants';
import type { Track } from '../types';
import type { VisualizerStyle } from '../Visualizer';
import { NowPlaying } from './NowPlaying';
import { TrackDetails } from './TrackDetails';
import { QueueList, type QueueListProps } from './QueueList';
import { XIcon } from '../icons';

/** What the lower pane shows. */
export type DetailsTab = 'track' | 'queue';
const TABS: { id: DetailsTab; label: string }[] = [
  { id: 'track', label: 'Selected' },
  { id: 'queue', label: 'Queue' },
];

interface RightPanelProps {
  visible: PaneToggles;
  /** Beside the track list, or floating over it in a narrow window. */
  overlay: boolean;
  /** Available height in pixels. */
  height: number;
  split: number;
  onSplit: (split: number) => void;
  onClosePane: (id: PaneId) => void;
  nowPlaying: {
    track: Track | null;
    artwork: string | null;
    isPlaying: boolean;
    positionSecs: number;
    onSeek: (secs: number) => void;
  };
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  queue: QueueListProps;
  /** The selected tracks, in list order. */
  selection: Track[];
  onPlay: (track: Track) => void;
  onEditTags: (track: Track) => void;
}

/** Now playing above the selected track's details, with a draggable divider. */
export function RightPanel(props: RightPanelProps) {
  const { visible, overlay, height, split, onSplit, onClosePane } = props;
  // Kept here so that hiding Now playing does not reset them.
  const [frameView, setFrameView] = useState<FrameView>('artwork');
  const [visualizerStyle, setVisualizerStyle] = useState<VisualizerStyle>('halo');
  // While the divider is dragged; saved once, when it is released.
  const [dragSplit, setDragSplit] = useState<number | null>(null);

  if (!visible.nowPlaying && !visible.details) return null;

  const both = visible.nowPlaying && visible.details;
  const top = topHeight(dragSplit ?? split, height);

  return (
    <aside
      aria-label="Track panel"
      className={cn(
        'flex w-72 shrink-0 flex-col border-l bg-background',
        overlay && 'absolute inset-y-0 right-0 z-30 shadow-xl',
      )}
    >
      {visible.nowPlaying && (
        <div className="min-h-0" style={both ? { height: top } : { flex: 1 }}>
          <NowPlaying
            {...props.nowPlaying}
            frameView={frameView}
            onFrameView={setFrameView}
            visualizerStyle={visualizerStyle}
            onVisualizerStyle={setVisualizerStyle}
            onEditTags={props.onEditTags}
            onClose={() => onClosePane('nowPlaying')}
          />
        </div>
      )}
      {both && (
        <Divider
          top={top}
          total={height}
          onDrag={setDragSplit}
          onCommit={(s) => {
            setDragSplit(null);
            onSplit(s);
          }}
          onCancel={() => setDragSplit(null)}
        />
      )}
      {visible.details && (
        <div className="min-h-0 flex-1">
          <DetailsPane tab={props.tab} onTab={props.onTab} onClose={() => onClosePane('details')}>
            {props.tab === 'queue' ? (
              <QueueList {...props.queue} />
            ) : (
              <TrackDetails
                tracks={props.selection}
                onPlay={props.onPlay}
                onEditTags={props.onEditTags}
              />
            )}
          </DetailsPane>
        </div>
      )}
    </aside>
  );
}

/** The lower pane: tabs, a close button, and a scrolling body. */
function DetailsPane({
  tab,
  onTab,
  onClose,
  children,
}: {
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label="Track details" className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-4 px-4 pb-1 pt-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => onTab(t.id)}
            aria-pressed={tab === t.id}
            className={cn('caption hover:text-foreground', tab === t.id && 'text-primary')}
          >
            {t.label}
          </button>
        ))}
        <button
          onClick={onClose}
          className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground"
          aria-label="Hide track details"
          title="Hide track details"
        >
          <XIcon size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">{children}</div>
    </section>
  );
}

const KEY_STEP = 16;

/** Drag, or focus and press Up/Down, to resize. Double-click resets. */
function Divider({
  top,
  total,
  onDrag,
  onCommit,
  onCancel,
}: {
  top: number;
  total: number;
  onDrag: (split: number) => void;
  onCommit: (split: number) => void;
  onCancel: () => void;
}) {
  const start = useRef<{ y: number; top: number; moved: boolean } | null>(null);
  const at = (e: PointerEvent) => {
    const s = start.current;
    return s ? splitAt(s.top + e.clientY - s.y, total) : null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const next =
      e.key === 'ArrowUp'
        ? top - KEY_STEP
        : e.key === 'ArrowDown'
          ? top + KEY_STEP
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? total
              : null;
    if (next === null) return;
    e.preventDefault();
    onCommit(splitAt(next, total));
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize Now playing and track details"
      aria-valuenow={Math.round(splitAt(top, total) * 100)}
      aria-valuemin={Math.round(splitAt(0, total) * 100)}
      aria-valuemax={Math.round(splitAt(total, total) * 100)}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      className="group flex shrink-0 cursor-row-resize touch-none items-center focus-visible:outline-none"
      style={{ height: DIVIDER }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { y: e.clientY, top, moved: false };
      }}
      onPointerMove={(e) => {
        const next = at(e);
        if (next === null || !start.current) return;
        // A plain click (or double-click) must not save a new position.
        if (e.clientY !== start.current.y) start.current.moved = true;
        if (start.current.moved) onDrag(next);
      }}
      onPointerUp={(e) => {
        const next = at(e);
        if (next !== null && start.current?.moved) onCommit(next);
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
        onCancel();
      }}
      onDoubleClick={() => onCommit(DEFAULT_SPLIT)}
      onKeyDown={onKeyDown}
    >
      <div className="h-px w-full bg-border transition-all group-hover:h-0.5 group-hover:bg-primary group-focus-visible:h-0.5 group-focus-visible:bg-primary" />
    </div>
  );
}
