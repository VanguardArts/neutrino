import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { cn } from '../lib/utils';
import { DEFAULT_SPLIT, DIVIDER, splitAt, topHeight } from '../lib/panes';
import type { PaneId, PaneToggles } from '../lib/panes';
import type { FrameView } from '../lib/constants';
import type { Track } from '../types';
import type { VisualizerStyle } from '../Visualizer';
import { NowPlaying } from './NowPlaying';
import { TrackDetails } from './TrackDetails';

interface RightPanelProps {
  visible: PaneToggles;
  /** Beside the track list, or floating over it in a narrow window. */
  overlay: boolean;
  /** Available height in pixels. */
  height: number;
  split: number;
  onSplit: (split: number) => void;
  onClosePane: (id: PaneId) => void;
  nowPlaying: { track: Track | null; artwork: string | null; isPlaying: boolean };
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
          <TrackDetails
            tracks={props.selection}
            onPlay={props.onPlay}
            onEditTags={props.onEditTags}
            onClose={() => onClosePane('details')}
          />
        </div>
      )}
    </aside>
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
