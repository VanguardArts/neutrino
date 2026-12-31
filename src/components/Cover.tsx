import { useEffect, useState } from 'react';
import { cn } from '../lib/utils';
import { keptCover, loadCover } from '../lib/covers';
import { MusicNoteIcon } from '../icons';

/** A track's cover thumbnail, or a note while there is none. */
export function Cover({ path, className }: { path: string; className?: string }) {
  const [loaded, setLoaded] = useState<{ path: string; cover: string | null } | null>(null);
  useEffect(() => loadCover(path, (cover) => setLoaded({ path, cover })), [path]);
  const cover = loaded?.path === path ? loaded.cover : keptCover(path);

  return (
    <div className={cn('overflow-hidden rounded-md border bg-secondary', className)}>
      {cover ? (
        <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <MusicNoteIcon className="h-1/4 w-1/4 text-muted-foreground" />
        </div>
      )}
    </div>
  );
}
