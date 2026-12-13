/** Download progress as a 0–1 fraction, or `null` when the size is unknown. */
export function progressFraction(downloaded: number, total: number | undefined): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(1, downloaded / total));
}

/** "4.2 MB" style size for the update dialog. */
export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Trims GitHub release notes for display: drops the installer boilerplate that
 * release.yml prepends, and caps the length.
 */
export function releaseNotes(body: string | undefined, max = 1200): string {
  const text = (body ?? '').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).trimEnd()}…`;
}
