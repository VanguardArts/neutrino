import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { updateTrackTags } from './tauri';
import { countTracks } from './lib/drag';
import { errorMessage } from './lib/errors';
import { commonValue, invalidChange, type BatchField, type TagChanges } from './lib/tagChanges';
import type { Track } from './types';
import { TagIcon, XIcon } from './icons';

const FIELDS: { key: BatchField; label: string }[] = [
  { key: 'artist', label: 'Artist' },
  { key: 'albumArtist', label: 'Album artist' },
  { key: 'album', label: 'Album' },
  { key: 'genre', label: 'Genre' },
  { key: 'year', label: 'Year' },
  { key: 'disc', label: 'Disc' },
  { key: 'composer', label: 'Composer' },
];

/** Edits tags of several tracks. Only the ticked fields are written. */
export function BatchTagEditor({
  tracks,
  onClose,
  onSaved,
}: {
  tracks: Track[];
  onClose: () => void;
  /** Called with the files that were changed. */
  onSaved: (paths: string[]) => void;
}) {
  const [changes, setChanges] = useState<TagChanges>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const stopRef = useRef(false);
  const saving = done !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const setField = (key: BatchField, value: string | undefined) =>
    setChanges((prev) => {
      const next = { ...prev };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  const save = async () => {
    const problem = invalidChange(changes);
    setError(problem);
    if (problem) return;
    stopRef.current = false;
    const saved: string[] = [];
    const failed: string[] = [];
    let reason = '';
    for (const [i, track] of tracks.entries()) {
      if (stopRef.current) break;
      setDone(i);
      try {
        await updateTrackTags(track.path, changes);
        saved.push(track.path);
      } catch (e) {
        failed.push(track.fileName);
        reason ||= errorMessage(e);
      }
    }
    setDone(null);
    if (saved.length > 0) onSaved(saved);
    if (failed.length > 0) {
      const others = failed.length > 1 ? ` and ${failed.length - 1} more` : '';
      setError(`Not changed: ${failed[0]}${others}. ${reason}`);
    } else if (stopRef.current) {
      setError(`Stopped. ${countTracks(saved.length)} changed.`);
    } else {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-editor-title"
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-lg border bg-card text-foreground shadow-xl"
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <TagIcon size={16} className="text-primary" />
          <div className="min-w-0 flex-1">
            <div id="batch-editor-title" className="text-sm font-medium">
              Edit tags of {countTracks(tracks.length)}
            </div>
            <div className="text-xs text-muted-foreground">Only ticked fields are changed.</div>
          </div>
          <button
            onClick={onClose}
            disabled={saving}
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-3">
          {FIELDS.map(({ key, label }) => {
            const common = commonValue(tracks, key);
            const value = changes[key];
            const ticked = value !== undefined;
            return (
              <div key={key} className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={ticked}
                  disabled={saving}
                  onChange={(e) => setField(key, e.target.checked ? (common ?? '') : undefined)}
                  aria-label={`Change ${label.toLowerCase()}`}
                  className="accent-primary"
                />
                <span className="caption w-24 shrink-0">{label}</span>
                <input
                  type="text"
                  value={value ?? common ?? ''}
                  disabled={saving}
                  onChange={(e) => setField(key, e.target.value)}
                  placeholder={
                    ticked ? 'Will be cleared' : common === null ? 'Unchanged' : 'Not set'
                  }
                  aria-label={label}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
                />
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
          <span
            role="status"
            className={
              error && !saving
                ? 'min-w-0 break-words text-xs text-destructive-foreground'
                : 'text-xs text-muted-foreground'
            }
          >
            {saving
              ? `Saving ${done + 1} of ${tracks.length}…`
              : (error ?? 'Saving writes tags back to the files.')}
          </span>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (saving) stopRef.current = true;
                else onClose();
              }}
            >
              {saving ? 'Stop' : 'Cancel'}
            </Button>
            <Button
              size="sm"
              onClick={() => void save()}
              disabled={saving || Object.keys(changes).length === 0}
            >
              Save
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
