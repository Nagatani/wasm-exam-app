import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { parseTheme, type Theme } from '../lib/theme';
import { ThemeContext } from './themeContextValue';

// The hook lives in ./useTheme, the context object in ./themeContextValue.
// public/theme.js reads it too, before the first paint.
// Holds only a theme someone picked: with nothing stored the default applies.
// (The former key, wasm-exam-theme, also held defaults nobody had picked.)
const STORAGE_KEY = 'wasm-exam-chosen-theme';

function readStoredTheme(): Theme {
  return parseTheme(localStorage.getItem(STORAGE_KEY));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);

  const setTheme = useCallback((chosen: Theme) => {
    localStorage.setItem(STORAGE_KEY, chosen);
    setThemeState(chosen);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // The browser's own bar takes the page background.
    const background = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}
