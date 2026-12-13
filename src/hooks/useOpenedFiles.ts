import { useEffect } from 'react';
import { isTauri, takeOpenedFiles } from '../tauri';
import { useLatest } from './useLatest';
import { useTauriEvent } from './useTauriEvent';
import type { ErrorReporter } from './usePlayback';

/**
 * Files opened from outside the app (double-click, "Open With", or a second
 * `neutrino <file>`): drained once on cold start, then delivered via the
 * `open-file` event.
 */
export function useOpenedFiles(
  apply: (paths: string[]) => Promise<void>,
  reportError: ErrorReporter,
) {
  const latest = useLatest(apply);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    (async () => {
      try {
        const paths = await takeOpenedFiles();
        if (active && paths.length) await latest.current(paths);
      } catch (e) {
        reportError('Could not open the files passed to Neutrino', e);
      }
    })();
    return () => {
      active = false;
    };
  }, [latest, reportError]);

  useTauriEvent<string[]>(
    'open-file',
    (paths) => void latest.current(paths),
    (e) => reportError('Could not listen for opened files', e),
  );
}
