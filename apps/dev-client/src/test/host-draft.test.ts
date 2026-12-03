// Pure tests for the host draft: protocol switching keeps a user-chosen port,
// and the save body carries protocol + options for each method.

import { describe, it, expect } from 'vitest';
import { PROTOCOL_DEFAULT_PORTS, desktopOptions, hostDraft, portAfterProtocolSwitch } from '../host-draft.js';
import type { Host } from '@remotedeck/types';

describe('portAfterProtocolSwitch', () => {
  it('switches a default port to the new method default', () => {
    expect(portAfterProtocolSwitch('22', 'rdp')).toBe('3389');
    expect(portAfterProtocolSwitch('3389', 'vnc')).toBe('5900');
    expect(portAfterProtocolSwitch('5900', 'ssh')).toBe('22');
  });

  it('switches an empty port too', () => {
    expect(portAfterProtocolSwitch('', 'vnc')).toBe('5900');
  });

  it('keeps a user-chosen port', () => {
    expect(portAfterProtocolSwitch('2222', 'rdp')).toBe('2222');
    expect(portAfterProtocolSwitch('13389', 'vnc')).toBe('13389');
  });
});

describe('desktopOptions', () => {
  const base = { domain: '', security: 'any' as const, ignoreCert: false, clipboard: true };

  it('sends an empty object for ssh', () => {
    expect(desktopOptions({ ...base, protocol: 'ssh' })).toEqual({});
  });

  it('sends security/ignoreCert/clipboard for rdp, with domain only when set', () => {
    expect(desktopOptions({ ...base, protocol: 'rdp' })).toEqual({ security: 'any', ignoreCert: false, clipboard: true });
    expect(desktopOptions({ ...base, protocol: 'rdp', domain: ' CORP ', ignoreCert: true, clipboard: false })).toEqual({ domain: 'CORP', security: 'any', ignoreCert: true, clipboard: false });
  });

  it('sends only clipboard for vnc', () => {
    expect(desktopOptions({ ...base, protocol: 'vnc', clipboard: false })).toEqual({ clipboard: false });
  });
});

describe('hostDraft', () => {
  it('fills desktop fields from the host and ssh defaults for a new host', () => {
    const host = {
      id: 'h1', name: 'Win', hostname: 'win.lan', port: 3389, username: 'user',
      protocol: 'rdp', options: { domain: 'corp', security: 'tls', ignoreCert: true, clipboard: false },
      credentialId: null, tags: ['folder:lab'], hostKeyFingerprint: null, hostKeyTrusted: true,
      createdAt: '', updatedAt: '',
    } as Host;
    expect(hostDraft(host)).toMatchObject({ protocol: 'rdp', domain: 'corp', security: 'tls', ignoreCert: true, clipboard: false, folder: 'lab' });
    expect(hostDraft(null)).toMatchObject({ protocol: 'ssh', domain: '', security: 'any', ignoreCert: true, clipboard: true, port: '22' });
  });

  it('documents the default port table', () => {
    expect(PROTOCOL_DEFAULT_PORTS).toEqual({ ssh: 22, rdp: 3389, vnc: 5900 });
  });
});
