// SSR UI tests for the workspace chrome overhaul:
// the expanded terminal drops its own 32px title bar (data-slim), the workspace
// toolbar owns the pane collapse/expand buttons, the dock toggle matches the
// real file-pane placement, and App.css replaces the forced 440px SFTP column
// width with container-query columns.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    loadAddon() {} open() {} write() {} writeln() {} reset() {} dispose() {} onData() {}
    rows = 24; cols = 80;
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@remotedeck/client-sdk', () => ({
  RemoteDeckClient: class {
    status() { return Promise.resolve({ sessions: { total: 0 } }); }
    listHosts() { return Promise.resolve([]); }
  },
}));

const HOST = {
  id: 'h1', name: 'K6', hostname: 'k6.internal', port: 22, username: 'operator',
  protocol: 'ssh' as const, options: {},
  credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
  createdAt: '', updatedAt: '',
};

async function renderWorkspace(overrides: Record<string, unknown> = {}): Promise<string> {
  vi.resetModules();
  const { WorkspacePane } = await import('../WorkspacePane.js');
  const React = await import('react');
  const { renderToString } = await import('react-dom/server');
  return renderToString(React.createElement(WorkspacePane, {
    tab: { id: 'tab-1', hostId: 'h1', label: 'K6 · 1', sessionId: null, sftpSessionId: null },
    host: HOST, client: {} as any, active: true, ...overrides,
  }));
}

/** Stand-in for localStorage so terminal-prefs can read a saved dock preference. */
function withPrefs(prefs: Record<string, unknown>): () => void {
  const store = JSON.stringify(prefs);
  const previous = (globalThis as { localStorage?: unknown }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => (key === 'remotedeck:prefs:v1' ? store : null), setItem() {}, removeItem() {} },
  });
  return () => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'localStorage');
    else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: previous });
  };
}

describe('Workspace chrome — slim terminal pane and toolbar collapse controls', () => {
  it('marks the expanded terminal slim and offers SSH 접기 in the workspace toolbar', async () => {
    const html = await renderWorkspace({ containerWidth: 1200 });
    expect(html).toContain('data-slim="true"');
    expect(html).toContain('aria-label="SSH 접기"');
    // The duplicated latency badge is gone; the bottom status bar owns ⇄ XXms.
    expect(html).not.toContain('rd-latency');
  });

  it('shows the terminal title bar again when the terminal is collapsed', async () => {
    const store = new Map<string, string>([['remotedeck:pane:v1:tab-1', JSON.stringify({ sshCollapsed: true })]]);
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: { getItem: (key: string) => store.get(key) ?? null, setItem(key: string, value: string) { store.set(key, value); }, removeItem(key: string) { store.delete(key); } },
    });
    try {
      const html = await renderWorkspace();
      expect(html).toContain('data-slim="false"');
      expect(html).toContain('aria-label="SSH 펼치기"');
    } finally {
      Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });
});

describe('Workspace chrome — dock toggle labels match the real file-pane side', () => {
  it('labels the move-to-bottom toggle on a right-docked pane', async () => {
    const html = await renderWorkspace({ containerWidth: 1200 });
    expect(html).toContain('aria-label="파일 창을 아래로"');
    expect(html).not.toContain('파일 창을 오른쪽으로');
  });

  it('labels the move-left toggle on a bottom-docked (but dockable) pane', async () => {
    const dispose = withPrefs({ dock: 'bottom' });
    try {
      const html = await renderWorkspace({ containerWidth: 1200 });
      expect(html).toContain('aria-label="파일 창을 왼쪽으로"');
      expect(html).not.toContain('파일 창을 아래로');
    } finally {
      dispose();
    }
  });
});

describe('Workspace chrome — App.css responsive SFTP columns', () => {
  it('drops the forced 440px column width for container-query columns', () => {
    const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../App.css'), 'utf8');
    expect(css).not.toContain('min-width: 440px');
    expect(css).toContain('@container sftpcol (max-width: 419px)');
    expect(css).toContain('@container sftpcol (max-width: 319px)');
  });
});
