import { useCallback, useEffect, useRef, useState } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { isTauri } from '../tauri';
import type { ErrorReporter } from './usePlayback';

/** First automatic check shortly after launch, then every six hours. */
const FIRST_CHECK_MS = 5_000;
const RECHECK_MS = 6 * 60 * 60 * 1000;

export type UpdaterPhase = 'idle' | 'available' | 'downloading' | 'installing' | 'restarting';

export interface UpdaterState {
  phase: UpdaterPhase;
  /** The newer version on GitHub, when one is available. */
  version: string | null;
  notes: string;
  downloaded: number;
  total: number | undefined;
}

const idle: UpdaterState = {
  phase: 'idle',
  version: null,
  notes: '',
  downloaded: 0,
  total: undefined,
};

/**
 * In-app updates from signed GitHub releases. Checks automatically in the
 * background (failures there are only logged — being offline is normal) and
 * on demand from Settings (failures and "up to date" are reported). Installing
 * downloads the platform's installer, verifies its signature against the
 * public key in tauri.conf.json, installs it, and relaunches Neutrino.
 */
export function useUpdater(
  reportError: ErrorReporter,
  notify: (message: string, tone?: 'error' | 'info') => void,
  /** Whether background checks may run (manual checks always can). */
  autoCheck: boolean,
) {
  const [state, setState] = useState<UpdaterState>(idle);
  const updateRef = useRef<Update | null>(null);
  const busyRef = useRef(false);

  const runCheck = useCallback(
    async (manual: boolean) => {
      if (!isTauri || busyRef.current) return;
      busyRef.current = true;
      try {
        const update = await check();
        if (update) {
          // Release the previous handle if a newer check replaced it.
          if (updateRef.current && updateRef.current !== update) {
            void updateRef.current.close().catch(() => undefined);
          }
          updateRef.current = update;
          setState((s) =>
            s.phase === 'idle' || s.phase === 'available'
              ? { ...idle, phase: 'available', version: update.version, notes: update.body ?? '' }
              : s,
          );
        } else if (manual) {
          notify('Neutrino is up to date.', 'info');
        }
      } catch (e) {
        if (manual) reportError('Could not check for updates', e);
        else console.warn('[neutrino] background update check failed:', e);
      } finally {
        busyRef.current = false;
      }
    },
    [notify, reportError],
  );

  useEffect(() => {
    if (!isTauri || !autoCheck) return;
    const first = setTimeout(() => void runCheck(false), FIRST_CHECK_MS);
    const every = setInterval(() => void runCheck(false), RECHECK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [runCheck, autoCheck]);

  const install = useCallback(async () => {
    const update = updateRef.current;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    setState((s) => ({ ...s, phase: 'downloading', downloaded: 0, total: undefined }));
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          setState((s) => ({ ...s, total: event.data.contentLength }));
        } else if (event.event === 'Progress') {
          const chunk = event.data.chunkLength;
          setState((s) => ({ ...s, downloaded: s.downloaded + chunk }));
        } else if (event.event === 'Finished') {
          setState((s) => ({ ...s, phase: 'installing' }));
        }
      });
      // On Windows the installer exits the app itself; elsewhere restart.
      setState((s) => ({ ...s, phase: 'restarting' }));
      await relaunch();
    } catch (e) {
      reportError('Could not install the update', e);
      setState((s) => ({ ...s, phase: 'available' }));
    } finally {
      busyRef.current = false;
    }
  }, [reportError]);

  return { ...state, checkNow: () => runCheck(true), install };
}
