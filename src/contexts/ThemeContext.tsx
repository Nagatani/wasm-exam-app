import { useEffect, useState, type ReactNode } from 'react';
import { parseTheme, type Theme } from '../lib/theme';
import { ThemeContext } from './themeContextValue';

// The hook lives in ./useTheme, the context object in ./themeContextValue.
// public/theme.js reads it too, before the first paint.
const STORAGE_KEY = 'wasm-exam-theme';

function readStoredTheme(): Theme {
  return parseTheme(localStorage.getItem(STORAGE_KEY));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(STORAGE_KEY, theme);
    // The browser's own bar takes the page background.
    const background = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}
