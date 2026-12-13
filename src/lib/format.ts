/** Format a duration in seconds as m:ss or h:mm:ss. */
export function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) secs = 0;
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/** Seek step label: "250 ms" below one second, otherwise "5s". */
export function formatSeekStep(secs: number): string {
  if (secs < 1) return `${Math.round(secs * 1000)} ms`;
  return `${secs}s`;
}
