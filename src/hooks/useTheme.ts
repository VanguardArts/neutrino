import { useEffect } from 'react';
import { ACCENTS, type Accent, type Theme } from '../lib/constants';

/** Applies the theme (following the OS when "system") and accent colour. */
export function useTheme(theme: Theme, accent: Accent) {
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const apply = () => root.classList.toggle('dark', mql.matches);
      apply();
      mql.addEventListener('change', apply);
      return () => mql.removeEventListener('change', apply);
    }
    root.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    const a = ACCENTS[accent];
    const root = document.documentElement;
    root.style.setProperty('--brand-primary-light', a.light);
    root.style.setProperty('--brand-primary-dark', a.dark);
  }, [accent]);
}
