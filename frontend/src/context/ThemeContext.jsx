import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Light (default) / dark theme for the public site. The choice is stored in localStorage and applied as
 * `theme-dark` on <html>. index.html applies it before first paint to avoid a flash.
 * The admin panel has its own styling, so the class is never applied under /admin.
 */
export const THEME_KEY = 'ma-theme';
const ThemeContext = createContext({ theme: 'light', toggle: () => {}, setTheme: () => {} });

const readStored = () => {
  try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
};

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readStored);
  const { pathname } = useLocation();
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('theme-dark', theme === 'dark' && !isAdmin);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' && !isAdmin ? '#0f151e' : '#f6f5f1');
  }, [theme, isAdmin]);

  const setTheme = useCallback((t) => {
    setThemeState(t);
    try { localStorage.setItem(THEME_KEY, t); } catch { /* storage unavailable: keep for this visit */ }
  }, []);
  const value = useMemo(() => ({ theme, setTheme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
