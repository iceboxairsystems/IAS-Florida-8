import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { readStorage, writeStorage } from '../lib/storage';
import { useIsomorphicLayoutEffect } from '../lib/hooks';

export const THEMES = ['dark', 'sol'] as const;
export type Theme = (typeof THEMES)[number];

export interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  setTheme: () => {},
  toggleTheme: () => {},
});

export interface ThemeProviderProps {
  children: ReactNode;
  /** Theme used when the user hasn't chosen one yet. Default "dark". */
  defaultTheme?: Theme;
  /** Controlled theme. */
  theme?: Theme;
  onThemeChange?: (theme: Theme) => void;
  /** localStorage key. Set to null to disable persistence. */
  storageKey?: string | null;
}

function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'sol';
}

/** Applies `data-theme` on <html> and updates the browser/OS chrome color. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme === 'sol' ? 'light' : 'dark';
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = theme === 'sol' ? '#f3f6fa' : '#050b14';
}

export function ThemeProvider({
  children,
  defaultTheme = 'dark',
  theme: controlled,
  onThemeChange,
  storageKey = 'ias.theme',
}: ThemeProviderProps) {
  const [inner, setInner] = useState<Theme>(() => {
    const stored = storageKey ? readStorage(storageKey) : null;
    return isTheme(stored) ? stored : defaultTheme;
  });
  const theme = controlled ?? inner;

  useIsomorphicLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);

  /* Follow other tabs. */
  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey && isTheme(event.newValue)) setInner(event.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageKey]);

  const setTheme = useCallback(
    (next: Theme) => {
      if (controlled === undefined) setInner(next);
      if (storageKey) writeStorage(storageKey, next);
      onThemeChange?.(next);
    },
    [controlled, storageKey, onThemeChange],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, setTheme, toggleTheme: () => setTheme(theme === 'dark' ? 'sol' : 'dark') }),
    [theme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
