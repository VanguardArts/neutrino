import { useEffect, useRef } from 'react';

/**
 * A ref that always holds the latest `value`, so a listener subscribed once
 * can call the freshest closure.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
