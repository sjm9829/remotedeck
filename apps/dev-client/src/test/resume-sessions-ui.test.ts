// SSR render tests for the ResumeSessions welcome section (see quick-connect-ui.test.ts for the pattern).

import { describe, it, expect } from 'vitest';
import type { Host } from '@remotedeck/types';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ResumeSessions } from '../ResumeSessions.js';
import type { ResumableSession, SessionLike } from '../session-history.js';

function host(overrides: Partial<Host> & Pick<Host, 'id' | 'name'>): Host {
  return {
    hostname: 'k6.internal', port: 22, username: 'operator', hostKeyFingerprint: null,
    protocol: 'ssh', options: {},
    hostKeyTrusted: true, credentialId: null, tags: [], createdAt: '', updatedAt: '',
    ...overrides,
  };
}

const now = new Date(2026, 5, 15, 12, 0, 0).getTime();

function item(overrides: { session?: Partial<SessionLike>; host?: Host }): ResumableSession<Host> {
  const session: SessionLike = {
    id: 's1', hostId: overrides.host?.id ?? 'h1', state: 'detached', writerId: null,
    createdAt: new Date(now - 30 * 60_000).toISOString(), updatedAt: new Date(now - 3 * 60_000).toISOString(),
    ...overrides.session,
  };
  return { session, host: overrides.host ?? host({ id: 'h1', name: 'K6' }) };
}

const noop = () => undefined;

function render(props: Partial<Parameters<typeof ResumeSessions>[0]> = {}): string {
  const base: Parameters<typeof ResumeSessions>[0] = { items: [], now, busyId: null, onResume: noop, onClose: noop };
  // renderToString interleaves <!-- --> markers inside interpolations; drop them
  // so text assertions can compare against what a user would see.
  return renderToString(createElement(ResumeSessions, { ...base, ...props })).replace(/<!-- -->/g, '');
}

describe('ResumeSessions (renderToString)', () => {
  it('renders nothing without items', () => {
    expect(render()).toBe('');
  });

  it('renders one row per item: led, name, address, detached label', () => {
    const html = render({ items: [item({})] });
    expect(html).toContain('aria-label="이어서 열 수 있는 세션"');
    expect(html.match(/rd-resume-row/g)).toHaveLength(1);
    expect(html).toContain('K6');
    expect(html).toContain('operator@k6.internal:22');
    expect(html).toContain('끊김 · 3분 전');
    expect(html).toContain('rd-host-led--connecting');
  });

  it('labels writer-free active sessions as having no open screen', () => {
    const html = render({ items: [item({ session: { state: 'active' } })] });
    expect(html).toContain('열린 화면 없음 · 3분 전');
    expect(html).toContain('rd-host-led--connected');
  });

  it('exposes accessible action buttons', () => {
    const html = render({ items: [item({})] });
    expect(html).toContain('aria-label="K6 세션 이어서 열기"');
    expect(html).toContain('aria-label="K6 세션 종료"');
    expect(html).toContain('이어서 열기');
    expect(html).toContain('종료');
  });

  it('disables both actions for the busy session only', () => {
    const busy = item({});
    const free = item({ session: { id: 's2' }, host: host({ id: 'h2', name: 'NAS' }) });
    const html = render({ items: [busy, free], busyId: 's1' });
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain('aria-label="NAS 세션 이어서 열기"');
  });
});
