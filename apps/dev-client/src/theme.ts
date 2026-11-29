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

function storedChoice(storage: Pick<Storage, 'getItem'> | null): 'system' | 'light' | 'dark' {
  try {
    const value = storage?.getItem(WORKBENCH_THEME_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/** The theme to use for a stored Workbench choice and the device preference. */
export function resolveTheme(choice: 'system' | 'light' | 'dark', prefersLight: boolean): ResolvedTheme {
  if (choice !== 'system') return choice;
  return prefersLight ? 'light' : 'dark';
}

function compute(): ResolvedTheme {
  const prefersLight = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;
  return resolveTheme(storedChoice(typeof localStorage === 'undefined' ? null : localStorage), prefersLight);
}

/** Call once before the first render. */
export function initTheme(): void {
  document.documentElement.dataset.theme = compute();
  window.addEventListener('storage', (event) => { if (event.key === null || event.key === WORKBENCH_THEME_KEY) document.documentElement.dataset.theme = compute(); });
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { document.documentElement.dataset.theme = compute(); });
}

const BLACK: ITheme = {
  background: '#111113', foreground: '#ececee', cursor: '#9ec5ff', cursorAccent: '#111113',
  selectionBackground: '#9ec5ff40',
};

/** The terminal palette, always black regardless of the app theme. */
export function terminalTheme(): ITheme {
  return BLACK;
}
