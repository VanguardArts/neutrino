import { useEffect } from 'react';
import { Button } from './ui/button';
import { Slider } from './ui/slider';
import { cn } from './lib/utils';
import { XIcon } from './icons';

/*
 * A 10-band graphic equalizer. Gains are applied in real time by the Rust
 * biquad pipeline; this panel just edits the shared [gains, enabled] state that
 * the parent persists and pushes to the backend.
 */

const FREQS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

const PRESETS: { name: string; gains: number[] }[] = [
  { name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Bass', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { name: 'Treble', gains: [0, 0, 0, 0, 0, 0, 2, 4, 5, 6] },
  { name: 'Vocal', gains: [-1, 0, 0, 1, 3, 3, 2, 0, 0, -1] },
  { name: 'Rock', gains: [5, 4, 2, 0, -1, 0, 2, 3, 4, 5] },
];

function dB(v: number): string {
  const n = Math.round(v * 10) / 10;
  return `${n > 0 ? '+' : ''}${n} dB`;
}

export function Equalizer({
  gains,
  enabled,
  onChange,
  onClose,
}: {
  gains: number[];
  enabled: boolean;
  onChange: (gains: number[], enabled: boolean) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const setBand = (i: number, v: number) => {
    const next = gains.slice();
    next[i] = v;
    onChange(next, enabled);
  };

  const applyPreset = (g: number[]) => onChange(g.slice(), enabled);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="equalizer-title"
        className="flex w-full max-w-md flex-col overflow-hidden rounded-lg border bg-card text-foreground shadow-xl"
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <span id="equalizer-title" className="text-sm font-medium">
            Equalizer
          </span>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onChange(gains, e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            Enabled
          </label>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {/* Presets */}
          <div className="mb-4 flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                onClick={() => applyPreset(p.gains)}
                className="rounded bg-secondary px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
              >
                {p.name}
              </button>
            ))}
          </div>

          {/* Bands */}
          <div className="flex flex-col gap-2">
            {FREQS.map((f, i) => (
              <div key={f} className="flex items-center gap-2">
                <span className="w-9 shrink-0 text-right text-[0.6rem] tabular text-muted-foreground">
                  {f}
                </span>
                <Slider
                  className="flex-1"
                  min={-12}
                  max={12}
                  step={1}
                  value={gains[i] ?? 0}
                  onValueChange={(v) => setBand(i, v)}
                  aria-label={`${f} Hz gain`}
                />
                <span
                  className={cn(
                    'w-14 shrink-0 text-xs tabular',
                    (gains[i] ?? 0) === 0 ? 'text-muted-foreground' : 'text-primary',
                  )}
                >
                  {dB(gains[i] ?? 0)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 border-t px-4 py-3">
          <Button variant="ghost" size="sm" onClick={() => onChange(Array(10).fill(0), enabled)}>
            Reset
          </Button>
          <div className="ml-auto">
            <Button size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
