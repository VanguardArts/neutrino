import { useEffect, useState } from 'react';
import { useLatest } from './useLatest';

/** Minutes offered in the sleep timer menu. */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90];

/**
 * Pauses playback after some time. It goes by the clock, so it also holds after
 * the computer has been asleep.
 */
export function useSleepTimer(onSleep: () => void) {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [minutesLeft, setMinutesLeft] = useState(0);
  const latest = useLatest(onSleep);

  useEffect(() => {
    if (deadline === null) return;
    const check = () => {
      const left = deadline - Date.now();
      if (left <= 0) {
        setDeadline(null);
        latest.current();
      } else {
        setMinutesLeft(Math.ceil(left / 60_000));
      }
    };
    check();
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [deadline, latest]);

  return {
    /** Minutes until playback pauses, or `null` when the timer is off. */
    minutesLeft: deadline === null ? null : minutesLeft,
    start: (minutes: number) => {
      setMinutesLeft(minutes);
      setDeadline(Date.now() + minutes * 60_000);
    },
    cancel: () => setDeadline(null),
  };
}
