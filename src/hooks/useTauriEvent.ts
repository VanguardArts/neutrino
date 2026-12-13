import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '../tauri';
import { useLatest } from './useLatest';

/**
 * Subscribes to a backend event for the component's lifetime, always calling
 * the latest `handler`. Safe against unmount before `listen` resolves.
 */
export function useTauriEvent<T>(
  name: string,
  handler: (payload: T) => void,
  onError?: (e: unknown) => void,
) {
  const latest = useLatest(handler);
  const latestError = useLatest(onError);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    listen<T>(name, (event) => latest.current(event.payload))
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch((e) => latestError.current?.(e));
    return () => {
      active = false;
      unlisten?.();
    };
  }, [name, latest, latestError]);
}
