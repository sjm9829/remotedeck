// Terminal split: pure layout helper unit tests plus SSR checks that the
// workspace toolbar exposes the 좌우/상하 split toggles.
import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_TERM_SPLIT_RATIO,
  MAX_TERM_SPLIT_RATIO,
  MIN_TERM_SPLIT_RATIO,
  clampTermSplitRatio,
  nextSplitMode,
  resizeTermSplitWithKey,
} from '../terminal-split.js';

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

async function renderWorkspace(): Promise<string> {
  vi.resetModules();
  const { WorkspacePane } = await import('../WorkspacePane.js');
  const React = await import('react');
  const { renderToString } = await import('react-dom/server');
  return renderToString(React.createElement(WorkspacePane, {
    tab: { id: 'tab-1', hostId: 'h1', label: 'K6 · 1', sessionId: null, sftpSessionId: null },
    host: HOST, client: {} as any, active: true, containerWidth: 1200,
  }));
}

describe('clampTermSplitRatio', () => {
  it('keeps ratios inside [0.25, 0.75]', () => {
    expect(MIN_TERM_SPLIT_RATIO).toBe(0.25);
    expect(MAX_TERM_SPLIT_RATIO).toBe(0.75);
    expect(DEFAULT_TERM_SPLIT_RATIO).toBe(0.5);
    expect(clampTermSplitRatio(0.5)).toBe(0.5);
    expect(clampTermSplitRatio(0.1)).toBe(MIN_TERM_SPLIT_RATIO);
    expect(clampTermSplitRatio(0.9)).toBe(MAX_TERM_SPLIT_RATIO);
    expect(clampTermSplitRatio(0.4)).toBe(0.4);
  });

  it('falls back to the default for NaN', () => {
    expect(clampTermSplitRatio(Number.NaN)).toBe(DEFAULT_TERM_SPLIT_RATIO);
  });
});

describe('resizeTermSplitWithKey', () => {
  it('moves the divider horizontally with left/right arrows', () => {
    expect(resizeTermSplitWithKey(0.5, 'ArrowLeft', 'horizontal')).toBeCloseTo(0.45);
    expect(resizeTermSplitWithKey(0.5, 'ArrowRight', 'horizontal')).toBeCloseTo(0.55);
  });

  it('moves the divider vertically with up/down arrows', () => {
    expect(resizeTermSplitWithKey(0.5, 'ArrowUp', 'vertical')).toBeCloseTo(0.45);
    expect(resizeTermSplitWithKey(0.5, 'ArrowDown', 'vertical')).toBeCloseTo(0.55);
  });

  it('supports a custom step', () => {
    expect(resizeTermSplitWithKey(0.5, 'ArrowLeft', 'horizontal', 0.1)).toBeCloseTo(0.4);
  });

  it('jumps to the bounds on Home/End and clamps past them', () => {
    expect(resizeTermSplitWithKey(0.5, 'Home', 'horizontal')).toBe(MIN_TERM_SPLIT_RATIO);
    expect(resizeTermSplitWithKey(0.5, 'End', 'vertical')).toBe(MAX_TERM_SPLIT_RATIO);
    expect(resizeTermSplitWithKey(MIN_TERM_SPLIT_RATIO, 'ArrowLeft', 'horizontal')).toBe(MIN_TERM_SPLIT_RATIO);
    expect(resizeTermSplitWithKey(MAX_TERM_SPLIT_RATIO, 'ArrowDown', 'vertical')).toBe(MAX_TERM_SPLIT_RATIO);
  });

  it('ignores unrelated keys', () => {
    expect(resizeTermSplitWithKey(0.5, 'a', 'horizontal')).toBe(0.5);
    expect(resizeTermSplitWithKey(0.5, 'ArrowUp', 'horizontal')).toBe(0.5);
  });
});

describe('nextSplitMode', () => {
  it('toggles the active mode off and switches otherwise', () => {
    expect(nextSplitMode('none', 'horizontal')).toBe('horizontal');
    expect(nextSplitMode('none', 'vertical')).toBe('vertical');
    expect(nextSplitMode('horizontal', 'horizontal')).toBe('none');
    expect(nextSplitMode('vertical', 'horizontal')).toBe('horizontal');
    expect(nextSplitMode('horizontal', 'vertical')).toBe('vertical');
    expect(nextSplitMode('vertical', 'vertical')).toBe('none');
  });
});

describe('Workspace chrome — terminal split toggles', () => {
  it('renders 좌우/상하 split toggle buttons in the workspace toolbar', async () => {
    const html = await renderWorkspace();
    expect(html).toContain('aria-label="터미널 좌우 분할"');
    expect(html).toContain('aria-label="터미널 상하 분할"');
    expect(html).toContain('aria-pressed="false"');
  });
});
