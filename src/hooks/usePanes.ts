import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { fitsBoth, visiblePanes } from '../lib/panes';
import type { PaneId, PanelSettings, PaneToggles } from '../lib/panes';

/** Below this the panel would squeeze the track list, so it becomes an overlay. */
const WIDE = '(min-width: 1024px)';

function useIsWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

function useHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/**
 * Which right-panel panes are shown. In a wide window the saved toggles apply;
 * in a narrow one the panel is an overlay that starts closed, with toggles of
 * its own that are not saved.
 */
export function usePanes(
  area: RefObject<HTMLElement | null>,
  panel: PanelSettings,
  setPanel: (update: (p: PanelSettings) => PanelSettings) => void,
) {
  const wide = useIsWide();
  const height = useHeight(area);
  const [overlay, setOverlay] = useState<PaneToggles>({ nowPlaying: false, details: false });
  // In a window too short for both panes, the one asked for last.
  const [preferred, setPreferred] = useState<PaneId>('nowPlaying');

  const visible = visiblePanes(wide ? panel : overlay, fitsBoth(height), preferred);

  const setPane = useCallback(
    (id: PaneId, on: boolean) => {
      if (wide) setPanel((p) => ({ ...p, [id]: on }));
      else setOverlay((o) => ({ ...o, [id]: on }));
      setPreferred(on ? id : 'nowPlaying');
    },
    [wide, setPanel],
  );

  return { wide, height, visible, setPane };
}
