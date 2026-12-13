import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { Slider } from '../ui/slider';
import { cn } from '../lib/utils';
import { formatSeekStep } from '../lib/format';
import { ACCENTS, ACCENT_LIST, SEEK_PRESET_SECS, type Accent, type Theme } from '../lib/constants';
import type { ReplayGainMode } from '../types';
import { SettingsIcon } from '../icons';

export interface SettingsMenuProps {
  theme: Theme;
  onTheme: (t: Theme) => void;
  accent: Accent;
  onAccent: (a: Accent) => void;
  seekStepSecs: number;
  onSeekStep: (secs: number) => void;
  replayGainMode: ReplayGainMode;
  replayGainPreamp: number;
  onReplayGain: (mode: ReplayGainMode, preampDb: number) => void;
  appVersion: string;
  onCheckForUpdates: () => void;
  autoUpdateCheck: boolean;
  onAutoUpdateCheck: (on: boolean) => void;
}

/** The settings button and its popover (theme, accent, seek step, ReplayGain). */
export function SettingsMenu(props: SettingsMenuProps) {
  const {
    theme,
    onTheme,
    accent,
    onAccent,
    seekStepSecs,
    onSeekStep,
    replayGainMode,
    replayGainPreamp,
    onReplayGain,
    appVersion,
    onCheckForUpdates,
    autoUpdateCheck,
    onAutoUpdateCheck,
  } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setOpen((v) => !v)}
        title="Settings"
        aria-label="Settings"
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <SettingsIcon size={18} />
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Settings"
          className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border bg-popover p-3 text-foreground shadow-lg"
        >
          <div className="mb-3">
            <div className="caption mb-2">Theme</div>
            <div className="flex gap-1 rounded-md bg-secondary p-0.5">
              {(['system', 'dark', 'light'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => onTheme(t)}
                  aria-pressed={theme === t}
                  className={cn(
                    'flex-1 rounded px-1 py-1 text-xs capitalize transition-colors',
                    theme === t
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-3">
            <div className="caption mb-2">Accent</div>
            <div className="flex items-center gap-2.5">
              {ACCENT_LIST.map((a) => {
                const active = accent === a;
                return (
                  <button
                    key={a}
                    onClick={() => onAccent(a)}
                    aria-pressed={active}
                    title={a}
                    aria-label={`${a} accent`}
                    className={cn(
                      'h-6 w-6 rounded-full transition-transform hover:scale-110',
                      active && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
                    )}
                    style={{ backgroundColor: ACCENTS[a].light }}
                  />
                );
              })}
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="caption">Seek step</span>
              <span className="text-xs tabular text-primary">{formatSeekStep(seekStepSecs)}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SEEK_PRESET_SECS.map((v) => {
                const active = seekStepSecs === v;
                return (
                  <button
                    key={v}
                    onClick={() => onSeekStep(v)}
                    aria-pressed={active}
                    className={cn(
                      'rounded px-2 py-0.5 text-xs tabular transition-colors',
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {v}s
                  </button>
                );
              })}
            </div>
            <CustomSeekInput onChange={onSeekStep} />
          </div>

          <div className="mb-3 border-t pt-3">
            <div className="caption mb-2">Replay gain</div>
            <div className="mb-2 flex gap-1 rounded-md bg-secondary p-0.5">
              {(['off', 'track', 'album'] as ReplayGainMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => onReplayGain(m, replayGainPreamp)}
                  aria-pressed={replayGainMode === m}
                  className={cn(
                    'flex-1 rounded px-1 py-1 text-xs capitalize transition-colors',
                    replayGainMode === m
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Pre-amp</span>
              <span className="text-xs tabular text-primary">
                {replayGainPreamp > 0 ? '+' : ''}
                {replayGainPreamp.toFixed(1)} dB
              </span>
            </div>
            <Slider
              min={-20}
              max={20}
              step={0.5}
              value={replayGainPreamp}
              onValueChange={(v) => onReplayGain(replayGainMode, v)}
              aria-label="Replay gain pre-amp"
            />
            <p className="mt-2 text-[0.65rem] leading-snug text-muted-foreground">
              Normalizes loudness from embedded ReplayGain tags. Applied when a track loads.
            </p>
          </div>

          <div className="border-t pt-3">
            <div className="caption mb-1">About</div>
            <div className="text-xs leading-relaxed text-muted-foreground">
              Neutrino{appVersion ? ` ${appVersion}` : ''} — a local-first music player. Your
              library never leaves this device.
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2 w-full"
              onClick={onCheckForUpdates}
            >
              Check for updates
            </Button>
            <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={autoUpdateCheck}
                onChange={(e) => onAutoUpdateCheck(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              Check for updates automatically
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

/** Custom seek step entry: a number plus a seconds/milliseconds unit. */
function CustomSeekInput({ onChange }: { onChange: (seconds: number) => void }) {
  const [unit, setUnit] = useState<'s' | 'ms'>('s');
  const [raw, setRaw] = useState('');

  const submit = () => {
    const n = Number(raw);
    if (!raw.trim() || !Number.isFinite(n) || n <= 0) return;
    onChange(unit === 's' ? n : n / 1000);
    setRaw('');
  };

  return (
    <div className="mt-2 flex items-center gap-1.5">
      <input
        type="number"
        min={1}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        placeholder="Custom…"
        aria-label="Custom seek step"
        className="h-7 w-20 rounded-md border border-input bg-card px-2 text-xs tabular outline-none placeholder:text-muted-foreground focus:border-ring"
      />
      <select
        value={unit}
        onChange={(e) => setUnit(e.target.value as 's' | 'ms')}
        aria-label="Seek step unit"
        className="h-7 rounded-md border border-input bg-card px-1 py-0 text-xs outline-none focus:border-ring"
      >
        <option value="s">seconds</option>
        <option value="ms">milliseconds</option>
      </select>
    </div>
  );
}
