import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { getSetting, setSetting } from '../data/deviceSettings';
import { onAccountSettingsChanged } from '../data/accountSettings';
import { hostIsDark } from '../nextcloud/embed';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { DARK, LIGHT, type UiColors } from '../theme/colors';
import { resolveDark, type ThemeMode } from '../theme/themeMode';

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  dark: boolean;
}

const ThemeContext = createContext<ThemeState | null>(null);

function savedMode(): ThemeMode {
  const v = getSetting('theme');
  return v === 'light' || v === 'dark' ? v : 'auto';
}

/** Holds the theme preference (auto / light / dark), which follows my account (data/accountSettings.ts). */
/**
 * Inside the Nextcloud page (Nextcloud build in a frame of it): Nextcloud's theme stands for the
 * system's, so "Auto" follows the light or dark theme chosen in Nextcloud (src/nextcloud/embed.ts).
 */
function useHostScheme(): 'dark' | 'light' | null {
  const [host] = useState<'dark' | 'light' | null>(() => {
    if (!NEXTCLOUD_BUILD) return null;
    const dark = hostIsDark();
    return dark === null ? null : dark ? 'dark' : 'light';
  });
  return host;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const host = useHostScheme();
  const scheme = useColorScheme();
  const system = host ?? scheme;
  const [mode, setModeState] = useState<ThemeMode>(savedMode);
  // Chosen on another of my devices (the theme follows the account): applied here too.
  useEffect(() => onAccountSettingsChanged(() => setModeState(savedMode())), []);
  const value = useMemo(
    () => ({
      mode,
      setMode: (m: ThemeMode) => {
        setSetting('theme', m);
        setModeState(m);
      },
      dark: resolveDark(mode, system),
    }),
    [mode, system],
  );
  const dark = value.dark;
  // Web app: the browser's bars (the iPhone status bar of a Home Screen app, Android's address bar)
  // take the app's theme, also when it differs from the system's (the page's meta follow the system).
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const color = (dark ? DARK : LIGHT).background;
    // The page behind the app (scripts/pwa.mjs, style#tl-theme): what shows under the iPhone status
    // bar and in any strip of the screen the app does not cover. Set before React mounts from the
    // saved choice or the system's; follows the resolved theme from here on ("Auto" included).
    document.documentElement.setAttribute('data-tl-theme', dark ? 'dark' : 'light');
    document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.setAttribute('content', dark ? 'dark' : 'light');
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    if (metas.length === 0) {
      const m = document.createElement('meta');
      m.name = 'theme-color';
      document.head.appendChild(m);
      m.content = color;
      return;
    }
    metas.forEach((m) => {
      m.removeAttribute('media');
      m.content = color;
    });
  }, [dark]);
  return createElement(ThemeContext.Provider, { value }, children);
}

export function useThemeMode(): ThemeState {
  const ctx = useContext(ThemeContext);
  const system = useColorScheme();
  // Outside a provider: follow the system, preference cannot be changed.
  return ctx ?? { mode: 'auto', setMode: () => {}, dark: system === 'dark' };
}

export function useIsDark(): boolean {
  return useThemeMode().dark;
}

export function useUiColors(): UiColors {
  return useIsDark() ? DARK : LIGHT;
}
