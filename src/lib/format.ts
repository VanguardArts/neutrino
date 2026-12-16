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

/** File size, such as "8.2 MB". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Sample rate, such as "44.1 kHz". */
export function formatRate(hz: number | null): string {
  if (!hz) return '—';
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

export function formatBitrate(kbps: number | null): string {
  return kbps ? `${kbps} kbps` : '—';
}
