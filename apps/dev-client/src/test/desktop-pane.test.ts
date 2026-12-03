// DesktopPane SSR tests. The vitest run is node-only, so effects do not fire:
// we assert the pane markup (toolbar, screen, overlays) renders and that neither
// the Guacamole client nor xterm's Terminal is ever constructed for it.
// The mount flow (session create → tunnel → client) is exercised by
// desktop-tunnel.test.ts against the real tunnel.

import { describe, it, expect, vi } from 'vitest';
import type { Host } from '@remotedeck/types';

const mocks = vi.hoisted(() => {
  const clients: unknown[] = [];
  const terminals: unknown[] = [];
  class FakeClient {
    constructor(tunnel: unknown) { clients.push(tunnel); }
    getDisplay() { return { getElement: () => null, getWidth: () => 0, getHeight: () => 0, scale() {}, onresize: null }; }
    connect() {} disconnect() {} sendSize() {} sendKeyEvent() {} sendMouseState() {}
    onstatechange = null; onerror = null; onclipboard = null;
  }
  class FakeTerminal { constructor() { terminals.push(this); } }
  return { clients, terminals, FakeClient, FakeTerminal };
});

vi.mock('../guac.js', () => ({
  Guacamole: {
    Client: mocks.FakeClient,
    Mouse: { State: class { x = 0; y = 0; constructor(properties: Record<string, unknown>) { Object.assign(this, properties); } }, Touchpad: class {}, Touchscreen: class {} },
  },
  GuacamoleTypes: {},
}));
vi.mock('../desktop-tunnel.js', () => ({ createDesktopTunnel: () => ({}) }));
vi.mock('@xterm/xterm', () => ({ Terminal: mocks.FakeTerminal }));

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DesktopPane } from '../DesktopPane.js';

function host(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h1', name: 'Win', hostname: 'win.lan', port: 3389, username: 'user',
    protocol: 'rdp', options: {}, credentialId: null, tags: [],
    hostKeyFingerprint: null, hostKeyTrusted: true, createdAt: '', updatedAt: '',
    ...overrides,
  };
}

const tab = { id: 'workspace-1', hostId: 'h1', label: 'Win · 1', sessionId: null, sftpSessionId: null };

describe('DesktopPane (renderToString)', () => {
  it('renders the desktop pane for an RDP host tab', () => {
    const html = renderToString(createElement(DesktopPane, { tab, host: host(), client: {} as never, active: true }));
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('rd-desktop-screen');
    expect(html).toContain('aria-label="Win 원격 화면"');
    expect(html).toContain('rd-workspace-toolbar');
    expect(html).toContain('<span class="rd-chip">RDP</span>');
    expect(html).toContain('연결 중');
    expect(html).toContain('Ctrl+Alt+Del');
    expect(html).toContain('클립보드 보내기');
    expect(html).toContain('전체화면');
    expect(html).toContain('연결하는 중입니다');
  });

  it('hides clipboard controls when host.options.clipboard is false', () => {
    const html = renderToString(createElement(DesktopPane, { tab, host: host({ options: { clipboard: false } }), client: {} as never, active: true }));
    expect(html).not.toContain('클립보드 보내기');
  });

  it('never creates a Guacamole client or an xterm Terminal during SSR', () => {
    renderToString(createElement(DesktopPane, { tab, host: host(), client: {} as never, active: true }));
    expect(mocks.clients).toHaveLength(0);
    expect(mocks.terminals).toHaveLength(0);
  });
});
