// Protocol badges in host lists: SSH-only host-key warnings and the protocol
// icon that replaces the bottom VNC/RDP chip.

import { describe, it, expect } from 'vitest';
import type { Host } from '@remotedeck/types';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { HostProtocolIcon } from '../icons.js';
import { needsHostKeyWarning } from '../host-status.js';
import { QuickConnect } from '../QuickConnect.js';
import type { HostLedStatus } from '../host-status.js';

describe('needsHostKeyWarning', () => {
  it('warns only for SSH hosts whose host key is not trusted', () => {
    expect(needsHostKeyWarning({ protocol: 'ssh', hostKeyTrusted: false })).toBe(true);
    expect(needsHostKeyWarning({ protocol: 'ssh', hostKeyTrusted: true })).toBe(false);
  });

  it('never warns for VNC or RDP hosts', () => {
    expect(needsHostKeyWarning({ protocol: 'vnc', hostKeyTrusted: false })).toBe(false);
    expect(needsHostKeyWarning({ protocol: 'rdp', hostKeyTrusted: false })).toBe(false);
  });
});

describe('HostProtocolIcon', () => {
  const render = (protocol: 'ssh' | 'vnc' | 'rdp') => renderToString(createElement(HostProtocolIcon, { protocol }));

  it('renders distinct SVG paths per protocol', () => {
    const ssh = render('ssh');
    const vnc = render('vnc');
    const rdp = render('rdp');
    expect(ssh).toContain('m7 9 3.5 3L7 15');
    expect(vnc).toContain('M8 20h8');
    expect(rdp).toContain('M16.5 9h3');
    expect(new Set([ssh, vnc, rdp]).size).toBe(3);
  });

  it('exposes protocol classes and accessible labels', () => {
    const ssh = render('ssh');
    expect(ssh).toContain('rd-protocol-icon--ssh');
    expect(ssh).toContain('aria-label="SSH"');

    const vnc = render('vnc');
    expect(vnc).toContain('rd-protocol-icon--vnc');
    expect(vnc).toContain('aria-label="VNC"');

    const rdp = render('rdp');
    expect(rdp).toContain('rd-protocol-icon--rdp');
    expect(rdp).toContain('aria-label="RDP"');
  });
});

describe('QuickConnect protocol icons', () => {
  function host(overrides: Partial<Host> & Pick<Host, 'id' | 'name'>): Host {
    return {
      hostname: 'k6.internal', port: 22, username: 'operator', hostKeyFingerprint: null,
      protocol: 'ssh', options: {},
      hostKeyTrusted: true, credentialId: null, tags: ['folder:compute'], createdAt: '', updatedAt: '',
      ...overrides,
    };
  }

  const noop = () => undefined;
  const statuses = new Map<string, HostLedStatus>();

  function render(hosts: Host[]): string {
    return renderToString(createElement(QuickConnect, {
      hosts,
      recent: {},
      statusOf: (item) => statuses.get(item.id) ?? 'idle',
      isArchived: () => false,
      onClose: noop,
      onSelect: noop,
      onOpenNew: noop,
      onAddHost: noop,
    })).replace(/<!-- -->/g, '');
  }

  it('renders the VNC icon before the host name and drops the VNC chip', () => {
    const html = render([host({ id: 'v', name: 'Mac Desktop', protocol: 'vnc' })]);
    expect(html).toContain('rd-protocol-icon--vnc');
    expect(html.indexOf('rd-protocol-icon--vnc')).toBeLessThan(html.indexOf('rd-quick-name'));
    expect(html).not.toContain('<span class="rd-chip">VNC</span>');
    expect(html).toContain('<span class="rd-chip">compute</span>');
  });

  it('renders the RDP icon before the host name and drops the RDP chip', () => {
    const html = render([host({ id: 'r', name: 'Windows Box', protocol: 'rdp' })]);
    expect(html).toContain('rd-protocol-icon--rdp');
    expect(html.indexOf('rd-protocol-icon--rdp')).toBeLessThan(html.indexOf('rd-quick-name'));
    expect(html).not.toContain('<span class="rd-chip">RDP</span>');
    expect(html).toContain('<span class="rd-chip">compute</span>');
  });
});
