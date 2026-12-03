// Liveness for remote-desktop hosts: a TCP probe replaces the SSH KEX probe and
// the SSH transport must not be touched.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLivenessChecker, type LivenessHost } from '../liveness.js';
import type { SshTransport, TransportTarget } from '@remotedeck/core/session/transport';

function fakeTransport(): SshTransport & { calls: TransportTarget[] } {
  const calls: TransportTarget[] = [];
  return {
    calls,
    async observeFingerprint(target: TransportTarget) { calls.push(target); return 'SHA256:fp'; },
    async connectShell() { throw new Error('not used'); },
  };
}

describe('liveness for desktop hosts (tcp probe)', () => {
  it('uses the injected TCP probe and never calls the SSH transport', async () => {
    const transport = fakeTransport();
    let probes = 0;
    const check = createLivenessChecker(transport, {
      tcpProbe: async () => { probes++; },
    });
    const result = await check({ id: 'h1', hostname: '10.0.0.7', port: 3389, username: 'u', protocol: 'rdp' });
    assert.equal(result.alive, true);
    assert.equal(result.code, 'ok');
    assert.equal(probes, 1);
    assert.equal(transport.calls.length, 0, 'SSH KEX must not run against an rdp host');
  });

  it('maps a failed TCP probe to alive=false with a stable code', async () => {
    const check = createLivenessChecker(fakeTransport(), {
      tcpProbe: async () => { const e: any = new Error('refused'); e.code = 'unreachable'; throw e; },
    });
    const result = await check({ id: 'h1', hostname: '10.0.0.7', port: 5900, username: 'u', protocol: 'vnc' });
    assert.equal(result.alive, false);
    assert.equal(result.code, 'unreachable');
  });

  it('still uses the SSH transport for ssh hosts even with a probe injected', async () => {
    const transport = fakeTransport();
    let probes = 0;
    const check = createLivenessChecker(transport, { tcpProbe: async () => { probes++; } });
    await check({ id: 'h1', hostname: '10.0.0.7', port: 22, username: 'u', protocol: 'ssh' });
    assert.equal(probes, 0);
    assert.equal(transport.calls.length, 1);
  });

  it('caches desktop results within the TTL without re-probing', async () => {
    const transport = fakeTransport();
    let probes = 0;
    const check = createLivenessChecker(transport, { ttlMs: 60_000, tcpProbe: async () => { probes++; } });
    const host: LivenessHost = { id: 'h1', hostname: '10.0.0.7', port: 3389, username: 'u', protocol: 'rdp' };
    await check(host);
    await check(host);
    assert.equal(probes, 1);
  });
});
