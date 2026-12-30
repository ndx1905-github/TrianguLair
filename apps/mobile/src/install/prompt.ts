/**
 * The browser's own install prompt (Chrome, Edge, Samsung Internet on Android, and desktop
 * Chromium): `beforeinstallprompt` is kept when it fires (listened to from the start,
 * app/_layout.tsx imports this module), so « Installer » is one tap. iOS and Firefox never fire
 * it: the screens show the menu steps instead (install/platform.ts).
 */
import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    emit();
  });
}

const snapshot = () => (installed ? 'installed' : deferred ? 'ready' : 'none');

/** `ready`: one tap installs; `installed`: just installed; `none`: show the menu steps. */
export function useInstallPrompt(): { state: 'ready' | 'installed' | 'none'; install: () => Promise<boolean> } {
  const state = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    snapshot,
    snapshot,
  ) as 'ready' | 'installed' | 'none';
  const install = async () => {
    const e = deferred;
    if (!e) return false;
    deferred = null;
    emit();
    try {
      await e.prompt();
      const choice = await e.userChoice;
      return choice.outcome === 'accepted';
    } catch {
      return false;
    }
  };
  return { state, install };
}
