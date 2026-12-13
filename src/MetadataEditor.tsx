import { useEffect, useState } from 'react';
import { Button } from './ui/button';
import { cn } from './lib/utils';
import { trackMetadata, writeTrackMetadata } from './tauri';
import { errorMessage } from './lib/errors';
import type { EditableTags, Track, TrackMetadata } from './types';
import { PencilIcon, TagIcon, XIcon } from './icons';

/*
 * The metadata viewer + editor, ported conceptually from Audio Scrub: it shows
 * every embedded tag field (read-only) alongside the standard, editable fields,
 * and writes edits back without re-encoding the audio. Editing is done natively
 * in Rust through `lofty`.
 */

const FIELDS: { key: keyof EditableTags; label: string; hint?: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'albumArtist', label: 'Album artist' },
  { key: 'album', label: 'Album' },
  { key: 'genre', label: 'Genre' },
  { key: 'year', label: 'Year', hint: 'e.g. 2024' },
  { key: 'track', label: 'Track', hint: '3 or 3/12' },
  { key: 'disc', label: 'Disc', hint: '1 or 1/2' },
  { key: 'composer', label: 'Composer' },
  { key: 'comment', label: 'Comment' },
];

function formatBytes(n: number): string {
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

function formatRate(hz: number | null): string {
  if (!hz) return '—';
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

function formatBitrate(kbps: number | null): string {
  return kbps ? `${kbps} kbps` : '—';
}

export function MetadataEditor({
  track,
  onClose,
  onSaved,
}: {
  track: Track;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [meta, setMeta] = useState<TrackMetadata | null>(null);
  const [edits, setEdits] = useState<EditableTags | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    trackMetadata(track.path)
      .then((m) => {
        if (cancelled) return;
        setMeta(m);
        setEdits(m.editable);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [track.path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async () => {
    if (!edits) return;
    setSaving(true);
    setError(null);
    try {
      await writeTrackMetadata(track.path, edits);
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setSaving(false);
    }
  };

  const setField = (key: keyof EditableTags, value: string) => {
    setEdits((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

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
        aria-labelledby="tag-editor-title"
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border bg-card text-foreground shadow-xl"
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <TagIcon size={16} className="text-primary" />
          <div className="min-w-0 flex-1">
            <div id="tag-editor-title" className="text-sm font-medium">
              Edit tags
            </div>
            <div className="truncate text-xs text-muted-foreground">{track.fileName}</div>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error && !meta && (
            <div className="rounded-md border border-destructive bg-card px-3 py-2 text-xs text-destructive-foreground">
              {error}
            </div>
          )}

          {!meta && !error && (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>
          )}

          {meta && edits && (
            <>
              {/* File details */}
              <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <Detail label="Format" value={meta.format} />
                <Detail label="Bit rate" value={formatBitrate(meta.bitRate)} />
                <Detail label="Sample rate" value={formatRate(meta.sampleRate)} />
                <Detail label="Channels" value={meta.channels ? String(meta.channels) : '—'} />
                <Detail label="Bit depth" value={meta.bitDepth ? `${meta.bitDepth}-bit` : '—'} />
                <Detail label="File size" value={formatBytes(meta.fileSizeBytes)} />
              </div>

              {/* Editable fields */}
              <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <label
                    key={f.key}
                    className={cn('block', f.key === 'comment' && 'sm:col-span-2')}
                  >
                    <span className="caption">{f.label}</span>
                    <input
                      type="text"
                      value={edits[f.key]}
                      onChange={(e) => setField(f.key, e.target.value)}
                      placeholder={f.hint}
                      className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
                    />
                  </label>
                ))}
              </div>

              {/* All embedded fields (read-only viewer) */}
              <div className="border-t pt-3">
                <button
                  onClick={() => setShowAll((v) => !v)}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <PencilIcon size={12} />
                  {showAll ? 'Hide' : 'Show'} all {meta.fields.length} tag fields
                </button>
                {showAll && (
                  <div className="mt-2 max-h-56 overflow-y-auto rounded-md border bg-background">
                    {meta.fields.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                        No embedded tag fields.
                      </div>
                    ) : (
                      meta.fields.map((field, i) => (
                        <div
                          key={`${field.key}-${i}`}
                          className={cn(
                            'flex items-start gap-2 border-b border-border/60 px-3 py-1.5 text-xs last:border-0',
                          )}
                        >
                          <span className="w-40 shrink-0 truncate font-mono text-muted-foreground">
                            {field.key}
                          </span>
                          <span className="min-w-0 flex-1 break-all text-foreground">
                            {field.value}
                          </span>
                          {field.binary && (
                            <span className="shrink-0 text-[0.6rem] uppercase tracking-wide text-muted-foreground">
                              binary
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
          {error && meta ? (
            <span className="truncate text-xs text-destructive-foreground">{error}</span>
          ) : (
            <span className="text-xs text-muted-foreground">
              Saving writes tags back to the file.
            </span>
          )}
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={!edits || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular text-foreground">{value}</span>
    </div>
  );
}
