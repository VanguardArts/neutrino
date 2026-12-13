import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { formatMegabytes, progressFraction, releaseNotes } from '../lib/updater';
import type { UpdaterState } from '../hooks/useUpdater';

interface UpdateButtonProps extends UpdaterState {
  currentVersion: string;
  onInstall: () => void;
}

/**
 * Shown in the header only when a newer release exists. Opens a small panel
 * with the release notes and an "Install and restart" action with progress.
 */
export function UpdateButton(props: UpdateButtonProps) {
  const { phase, version, notes, downloaded, total, currentVersion, onInstall } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const busy = phase === 'downloading' || phase === 'installing' || phase === 'restarting';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!busy && ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, busy]);

  if (phase === 'idle' || !version) return null;

  const fraction = progressFraction(downloaded, total);
  const status =
    phase === 'downloading'
      ? fraction !== null
        ? `Downloading… ${Math.round(fraction * 100)}%`
        : `Downloading… ${formatMegabytes(downloaded)}`
      : phase === 'installing'
        ? 'Installing…'
        : phase === 'restarting'
          ? 'Restarting…'
          : null;
  const text = releaseNotes(notes);

  return (
    <div className="relative" ref={ref}>
      <Button
        size="sm"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Neutrino ${version} is available`}
      >
        {busy ? status : 'Update'}
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Update available"
          className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border bg-popover p-3 text-foreground shadow-lg"
        >
          <div className="text-sm font-medium">Neutrino {version} is available</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            You have {currentVersion || 'an older version'}.
          </div>
          {text && (
            <div className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md border bg-background px-2 py-1.5 text-xs text-muted-foreground">
              {text}
            </div>
          )}
          {busy && (
            <div className="mt-3" aria-live="polite">
              <div className="h-1.5 w-full overflow-hidden rounded bg-secondary">
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{
                    width: `${Math.round((fraction ?? (phase === 'downloading' ? 0.1 : 1)) * 100)}%`,
                  }}
                />
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{status}</div>
            </div>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)} disabled={busy}>
              Later
            </Button>
            <Button size="sm" onClick={onInstall} disabled={busy}>
              Install and restart
            </Button>
          </div>
          <p className="mt-2 text-[0.65rem] leading-snug text-muted-foreground">
            Downloaded from the official GitHub release and verified with Neutrino&apos;s signing
            key. Your library and settings are kept. On Linux you may be asked for your password.
          </p>
        </div>
      )}
    </div>
  );
}
