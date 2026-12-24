// Light / dark chrome follows the Workbench app; the SSH terminal is fixed black.
//
// Framed inside the Workbench (same origin, /remotedeck/), RemoteDeck reads the
// Workbench's own choice from localStorage `workbench.theme` ('system' | 'light'
// | 'dark') and follows changes to it (storage event). Opened on its own, or
// with 'system', it follows the device (prefers-color-scheme). The resolved
// theme lands on <html data-theme>, where App.css switches its tokens.
//
// The terminal pane itself stays black in both modes (2026-11-29 decision):
// light terminals wash out TUI colours, and the user wants an SSH terminal to
// always look like one.

import type { ITheme } from '@xterm/xterm';

export type ResolvedTheme = 'light' | 'dark';

export const WORKBENCH_THEME_KEY = 'workbench.theme';

/** The theme to use for a stored Workbench choice and the device preference. */
export function resolveTheme(choice: 'system' | 'light' | 'dark', prefersLight: boolean): ResolvedTheme {
  if (choice !== 'system') return choice;
  return prefersLight ? 'light' : 'dark';
}

type Choice = 'system' | 'light' | 'dark';

function storedChoice(): Choice {
  try {
    const value = localStorage.getItem(WORKBENCH_THEME_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Sync <html data-theme> with the Workbench choice. 'system' removes the
 * attribute so tokens.css follows prefers-color-scheme; 'light' / 'dark' pin
 * it. Keeps following the Workbench via the storage event.
 */
export function initTheme(): void {
  const apply = (): void => {
    const choice = storedChoice();
    if (choice === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
  };
  apply();
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === WORKBENCH_THEME_KEY) apply();
  });
}

const BLACK: ITheme = {
  background: '#111113', foreground: '#ececee', cursor: '#9ec5ff', cursorAccent: '#111113',
  selectionBackground: '#9ec5ff40',
};

/** The terminal palette, always black regardless of the app theme. */
export function terminalTheme(): ITheme {
  return BLACK;
}
