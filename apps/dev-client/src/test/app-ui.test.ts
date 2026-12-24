// SSR UI tests for the production <App/>.
//
// `import.meta.env.VITE_REMOTEDECK_MODE` is set per-test so the build-time
// `DEV_DIRECT` flag resolves the same way Vite would inline it. xterm and the
// SDK are stubbed at module load. Effects do not run under renderToString, so
// no WebSocket/terminal side effects occur here.

import { describe, it, expect, vi } from 'vitest';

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

const SAME_ORIGIN_ENV = { VITE_REMOTEDECK_MODE: 'same-origin', VITE_REMOTEDECK_BASE: '/remotedeck/' };
const DIRECT_ENV = { VITE_REMOTEDECK_MODE: 'direct' };

async function render(env: Record<string, string>): Promise<string> {
  // Replace import.meta.env contents so App's DEV_DIRECT constant resolves.
  for (const k of Object.keys(import.meta.env)) delete (import.meta.env as any)[k];
  Object.assign(import.meta.env, env);

  vi.doMock('./config.js', () => ({
    resolveConfig: () =>
      env.VITE_REMOTEDECK_MODE === 'direct'
        ? { mode: 'direct', baseUrl: '' }
        : { mode: 'same-origin', baseUrl: (env.VITE_REMOTEDECK_BASE ?? '/').replace(/\/+$/, '') },
  }));
  vi.resetModules();

  const { App } = await import('../App.js');
  const { renderToString } = await import('react-dom/server');
  return renderToString((await import('react')).createElement(App));
}

describe('App — same-origin (production) UI contract', () => {
  it('renders no API/token credential inputs', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).not.toContain('aria-label="API base"');
    expect(html).not.toContain('aria-label="API token"');
    expect(html).not.toMatch(/API (base|token)/);
  });

  it('renders no demo mutation strings', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).not.toContain('dev-secret');
    expect(html).not.toContain('example.com');
    expect(html).not.toContain('Add credential');
    expect(html).not.toContain('Add host');
    expect(html.toLowerCase()).not.toContain('dev client');
  });

  it('renders as an embedded tool without a redundant product header', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).not.toContain('<header');
    expect(html).not.toContain('HomeLab Console');
    expect(html).not.toContain('href="/"');
    expect(html).toContain('aria-label="저장된 호스트"');
    expect(html).toContain('aria-label="호스트 검색"');
    expect(html).toContain('+ 호스트');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="서버 세션"');
    expect(html).toContain('호스트를 누르면 열기');
  });

  it('provides accessible labels on the primary controls', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).toContain('aria-label="저장된 호스트"');
    expect(html).toContain('aria-label="원격 작업 공간"');
    expect(html).toContain('aria-label="호스트 새로고침"');
    // 2026-12-06: the app name is the host-list home button.
    expect(html).toContain('aria-label="RemoteDeck 초기화면으로 이동"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-controls="rd-host-drawer"');
    // First visit on desktop: the host list starts closed, so its toggle reports collapsed and offers to open it.
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="호스트 목록 열기"');
    expect(html).toContain('data-sidebar="hidden"');
    // The misleading "not an online indicator" legend is gone; LEDs now report live connections.
    expect(html).not.toContain('온라인 상태 아님');
    expect(html).not.toContain('rd-host-key-legend');
  });

  it('renders terminal and SFTP together and keeps an inactive workspace mounted', async () => {
    await render(SAME_ORIGIN_ENV);
    const { WorkspacePane } = await import('../App.js');
    const React = await import('react');
    const { renderToString } = await import('react-dom/server');
    const host = {
      id: 'h1', name: 'K6', hostname: 'k6.internal', port: 22, username: 'operator',
      protocol: 'ssh' as const, options: {},
      credentialId: null, tags: ['compute'], hostKeyFingerprint: null, hostKeyTrusted: false,
      createdAt: '', updatedAt: '',
    };
    const client = {} as any;
    const html = renderToString(React.createElement(React.Fragment, null,
      React.createElement(WorkspacePane, { tab: { id: 'tab-1', hostId: 'h1', label: 'K6 · 1', sessionId: null, sftpSessionId: null }, host, client, active: true }),
      React.createElement(WorkspacePane, { tab: { id: 'tab-2', hostId: 'h1', label: 'K6 · 2', sessionId: null, sftpSessionId: null }, host, client, active: false }),
    ));
    expect(html).toContain('aria-label="K6 SFTP 파일"');
    expect(html).toContain('aria-label="K6 터미널"');
    expect(html.indexOf('aria-label="K6 터미널"')).toBeLessThan(html.indexOf('aria-label="K6 SFTP 파일"'));
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="horizontal"');
    expect(html).toContain('aria-label="K6 작업 보기"');
    expect(html).toContain('data-mobile-view="terminal"');
    expect(html).toContain('data-ssh-collapsed="false"');
    expect(html).toContain('data-sftp-collapsed="false"');
    expect(html).toContain('aria-label="SSH 접기"');
    expect(html).toContain('aria-label="SFTP 접기"');
    expect(html).not.toContain('SSH + SFTP 연결');
    expect(html).not.toContain('SSH 해제');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('data-workspace-id="tab-1"');
    expect(html).toMatch(/aria-label="K6 · 2 작업 공간"[^>]*hidden=""[^>]*data-workspace-id="tab-2"/);
  });

  it('offers host deletion only when editing a saved host', async () => {
    await render(SAME_ORIGIN_ENV);
    const { HostModal } = await import('../App.js');
    const React = await import('react');
    const { renderToString } = await import('react-dom/server');
    const host = {
      id: 'h1', name: 'K6', hostname: 'k6.internal', port: 22, username: 'operator',
      protocol: 'ssh' as const, options: {},
      credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
      createdAt: '', updatedAt: '',
    };
    const props = { credentials: [], folders: [], busy: false, error: '', onCancel: () => {}, onSave: async () => {}, onDelete: () => {} };
    const editing = renderToString(React.createElement(HostModal, { ...props, host }));
    expect(editing).toContain('rd-modal-delete');
    expect(editing).toContain('삭제');
    const creating = renderToString(React.createElement(HostModal, { ...props, host: null }));
    expect(creating).not.toContain('rd-modal-delete');
  });

  it('re-mounts a workspace with the pane layout it had (collapsed file pane, size)', async () => {
    await render(SAME_ORIGIN_ENV);
    const { WorkspacePane } = await import('../App.js');
    const React = await import('react');
    const { renderToString } = await import('react-dom/server');
    const store = new Map<string, string>([['remotedeck:pane:v1:tab-1', JSON.stringify({ sftpCollapsed: true, sftpHeight: 400, mobileView: 'files' })]]);
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } });
    try {
      const host = { id: 'h1', name: 'K6', hostname: 'k6.internal', port: 22, username: 'operator', protocol: 'ssh' as const, options: {}, credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false, createdAt: '', updatedAt: '' };
      const html = renderToString(React.createElement(WorkspacePane, { tab: { id: 'tab-1', hostId: 'h1', label: 'K6 · 1', sessionId: null, sftpSessionId: null }, host, client: {} as any, active: true }));
      expect(html).toContain('data-sftp-collapsed="true"');
      expect(html).toContain('data-ssh-collapsed="false"');
      expect(html).toContain('aria-label="SFTP 펼치기"');
      expect(html).toContain('data-mobile-view="files"');
    } finally {
      Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });
});

describe('App — destructive-confirm modals (renderToString)', () => {
  // Overwrite (destructive) and delete confirmations must NOT render until the
  // user triggers them — proving uploads/deletes never auto-confirm at idle.
  it('renders no overwrite / delete / prompt dialogs at idle', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).not.toContain('aria-label="덮어쓰기 확인"');
    expect(html).not.toContain('aria-label="삭제 확인"');
    expect(html).not.toContain('aria-label="새 폴더 이름"');
  });

  it('does not offer a first-host CTA before the catalog resolves', async () => {
    const html = await render(SAME_ORIGIN_ENV);
    expect(html).toContain('호스트 목록을 불러오는 중입니다');
    expect(html).not.toContain('첫 호스트 추가');
    expect(html).toContain('+ 호스트</button>');
  });

  it('keeps the first-host CTA for an empty catalog only', async () => {
    const { welcomePanel } = await import('../App.js');
    expect(welcomePanel('loading', 0).action).toBeUndefined();
    expect(welcomePanel('error', 3).action).toBeUndefined();
    expect(welcomePanel('ready', 0).action).toBe('첫 호스트 추가');
  });

  it('names the saved hosts instead of asking for a first host', async () => {
    const { welcomePanel } = await import('../App.js');
    const panel = welcomePanel('ready', 15);
    expect(panel.title).toContain('15개');
    expect(panel.action).toBe('호스트 추가');
    expect(panel.body).toContain('호스트를 누르면');
  });
});

describe('App — direct (dev) UI contract', () => {
  it('renders the API base + token inputs only in direct mode', async () => {
    const html = await render(DIRECT_ENV);
    expect(html).toContain('aria-label="API base"');
    expect(html).toContain('aria-label="API token"');
    // Still a real Workbench client (no demo mutations or standalone product chrome)
    expect(html).not.toContain('<header');
    expect(html).not.toContain('dev-secret');
    expect(html).not.toContain('example.com');
  });
});
