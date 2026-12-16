import type { ReactNode } from 'react';
import { Button } from '../ui/button';
import { FolderPlusIcon, LogoIcon, SearchIcon } from '../icons';
import { SettingsMenu, type SettingsMenuProps } from './SettingsMenu';

interface HeaderProps {
  search: string;
  onSearch: (q: string) => void;
  onAddFolder: () => void;
  settings: SettingsMenuProps;
  /** Rendered before the settings button (update notifier, panel toggles). */
  extra?: ReactNode;
}

/** App bar: logo, library search, "Add folder", and settings. */
export function Header({ search, onSearch, onAddFolder, settings, extra }: HeaderProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
      <div className="flex items-center gap-2">
        <LogoIcon size={22} className="text-primary" />
        <span className="text-sm font-semibold tracking-tight">Neutrino</span>
      </div>

      <div className="relative ml-auto w-full max-w-sm">
        <SearchIcon
          size={16}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search your library…"
          className="h-8 w-full rounded-md border border-input bg-card pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
        />
      </div>

      <Button variant="outline" size="sm" onClick={onAddFolder}>
        <FolderPlusIcon size={15} />
        <span className="hidden sm:inline">Add folder</span>
      </Button>
      {extra}
      <SettingsMenu {...settings} />
    </header>
  );
}
