import { useEffect } from 'react';
import { isTextEntry } from '../lib/keyboard';
import { useLatest } from './useLatest';

interface Handlers {
  togglePlay: () => void;
  stop: () => void;
  seekBy: (delta: number) => void;
  seekStepSecs: number;
}

/**
 * Space toggles play/pause, Ctrl/Cmd+Space stops, Left/Right seek by the
 * configured step. Ignored while typing in text fields; the volume slider
 * keeps its native fine-grained arrow behaviour.
 */
export function useGlobalShortcuts(handlers: Handlers) {
  const latest = useLatest(handlers);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const h = latest.current;

      if (e.code === 'Space') {
        if (e.repeat) return;
        if (isTextEntry(el)) return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) h.stop();
        else h.togglePlay();
        return;
      }

      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if (isTextEntry(el)) return;
        if (
          el instanceof HTMLInputElement &&
          el.type === 'range' &&
          el.getAttribute('aria-label') === 'Volume'
        ) {
          return; // let the volume slider handle arrows natively
        }
        e.preventDefault();
        h.seekBy(h.seekStepSecs * (e.code === 'ArrowLeft' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [latest]);
}
