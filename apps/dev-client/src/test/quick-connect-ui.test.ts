// SSR render tests for the Quick Connect palette (see app-ui.test.ts for the pattern).

import { describe, it, expect } from 'vitest';
import type { Host } from '@remotedeck/types';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QuickConnect } from '../QuickConnect.js';
import type { HostLedStatus } from '../host-status.js';

function host(overrides: Partial<Host> & Pick<Host, 'id' | 'name'>): Host {
  return {
    hostname: 'k6.internal', port: 22, username: 'operator', hostKeyFingerprint: null,
    protocol: 'ssh', options: {},
    hostKeyTrusted: true, credentialId: null, tags: ['folder:compute'], createdAt: '', updatedAt: '',
    ...overrides,
  };
}

const noop = () => undefined;
const statuses = new Map<string, HostLedStatus>([['live', 'connected']]);

function render(props: Partial<Parameters<typeof QuickConnect>[0]> = {}): string {
  const base: Parameters<typeof QuickConnect>[0] = {
    hosts: [],
    recent: {},
    statusOf: (item) => statuses.get(item.id) ?? 'idle',
    isArchived: () => false,
    onClose: noop,
    onSelect: noop,
    onOpenNew: noop,
    onAddHost: noop,
  };
  // renderToString interleaves <!-- --> markers inside interpolations; drop them
  // so text assertions can compare against what a user would see.
  return renderToString(createElement(QuickConnect, { ...base, ...props })).replace(/<!-- -->/g, '');
}

describe('QuickConnect palette (renderToString)', () => {
  it('renders the dialog with combobox + listbox wiring', () => {
    const html = render({ hosts: [host({ id: 'a', name: 'K6' })] });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="빠른 연결"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).toMatch(/aria-activedescendant="[^"]+"/);
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="option"');
    expect(html).toContain('aria-selected="true"');
  });

  it('renders one row per result: LED, name, address, folder chip', () => {
    const html = render({ hosts: [host({ id: 'live', name: 'K6' })] });
    expect(html.match(/role="option"/g)).toHaveLength(1);
    expect(html).toContain('K6');
    expect(html).toContain('operator@k6.internal:22');
    expect(html).toContain('rd-host-led--connected');
    expect(html).toContain('rd-chip');
    expect(html).toContain('compute');
    expect(html).toContain('↑↓ 이동 · Enter 열기 · Ctrl+Enter 새 탭 · Esc 닫기');
  });

  it('offers to add a host when nothing matches', () => {
    const html = render({ hosts: [] });
    expect(html).toContain('일치하는 호스트가 없습니다');
    expect(html).toContain('새 호스트 추가');
    expect(html).not.toContain('role="option"');
  });
});
