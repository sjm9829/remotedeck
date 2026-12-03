// Host modal SSR tests for the desktop (RDP/VNC) fields. The vitest run is
// node-only (no jsdom), so the interactive protocol switch itself is covered by
// the pure portAfterProtocolSwitch/desktopOptions helpers in host-draft.test.ts.

import { describe, it, expect } from 'vitest';
import type { Host } from '@remotedeck/types';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { HostModal } from '../App.js';

function host(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h1', name: 'Win', hostname: 'win.lan', port: 3389, username: 'user',
    protocol: 'rdp', options: { security: 'tls', ignoreCert: false, clipboard: true },
    credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: true,
    createdAt: '', updatedAt: '',
    ...overrides,
  };
}

const props = { credentials: [], folders: [], busy: false, error: '', onCancel: () => undefined, onSave: async () => undefined, onDelete: () => undefined };

function renderModal(target: Host | null): string {
  return renderToString(createElement(HostModal, { ...props, host: target }));
}

describe('HostModal — desktop fields (renderToString)', () => {
  it('shows the connection-method select with SSH default for a new host', () => {
    const html = renderModal(null);
    expect(html).toContain('aria-label="연결 방식"');
    expect(html).toContain('<option value="ssh" selected="">');
    expect(html).toContain('value="22"');
    expect(html).not.toContain('aria-label="도메인"');
    expect(html).not.toContain('클립보드 허용');
  });

  it('shows RDP options (domain, security, cert, clipboard) for an RDP host', () => {
    const html = renderModal(host());
    expect(html).toContain('aria-label="도메인"');
    expect(html).toContain('aria-label="보안 방식"');
    expect(html).toContain('<option value="tls" selected="">');
    expect(html).toContain('인증서 검증 안 함');
    expect(html).toContain('클립보드 허용');
    expect(html).toContain('Windows Pro 이상에서 원격 데스크톱을 켜야 합니다');
  });

  it('flags the ignore-cert warning only when the host disables verification', () => {
    expect(renderModal(host({ options: { security: 'any', ignoreCert: true } }))).toContain('사내망 전용으로만 쓰세요');
    expect(renderModal(host())).not.toContain('사내망 전용으로만 쓰세요');
  });

  it('shows the VNC note and no RDP-only fields for a VNC host', () => {
    const html = renderModal(host({ protocol: 'vnc', port: 5900, options: { clipboard: true } }));
    expect(html).toContain('화면 공유');
    expect(html).not.toContain('aria-label="도메인"');
    expect(html).toContain('클립보드 허용');
  });

  it('does not render credential-type choices until a new credential is enabled', () => {
    expect(renderModal(host())).not.toContain('aria-label="새 자격 증명 방식"');
  });
});
