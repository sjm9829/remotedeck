// Unit tests for the host liveness checker (cache, dedupe, stable codes) and
// the /api/hosts/:id/liveness route (auth, 404, fake-transport probe).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createLivenessChecker } from '../liveness.js';
import type { SshTransport, TransportTarget } from '@remotedeck/core/session/transport';
import { resolveConfig, MIN_API_TOKEN_LENGTH } from '../config.js';
import { createApp } from '../app.js';
import { MemoryStore } from '@remotedeck/core/store';
import { FakeTransport } from '@remotedeck/core/session/transport';
import { FakeSftpTransport } from '@remotedeck/core/session/sftp-transport';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_TOKEN = 'a'.repeat(MIN_API_TOKEN_LENGTH + 8);
const AUTH = { authorization: `Bearer ${VALID_TOKEN}` };

function fakeTransport(behavior: (target: TransportTarget) => Promise<string>): SshTransport & { calls: TransportTarget[] } {
  const calls: TransportTarget[] = [];
  return {
    calls,
    async observeFingerprint(target: TransportTarget) { calls.push(target); return behavior(target); },
    async connectShell() { throw new Error('not used'); },
  };
}

describe('liveness checker', () => {
  it('reports alive on a successful KEX-only connect', async () => {
    const transport = fakeTransport(async () => 'SHA256:fp');
    const check = createLivenessChecker(transport);
    const result = await check({ id: 'h1', hostname: '10.0.0.1', port: 22, username: 'test' });
    assert.equal(result.alive, true);
    assert.equal(result.code, 'ok');
    assert.equal(transport.calls.length, 1);
    assert.equal(transport.calls[0].host, '10.0.0.1');
  });

  it('maps a rejected probe to alive=false with the stable error code', async () => {
    const transport = fakeTransport(async () => { const e: any = new Error('timed out'); e.code = 'timeout'; throw e; });
    const check = createLivenessChecker(transport);
    const result = await check({ id: 'h1', hostname: '10.0.0.1', port: 22, username: 'test' });
    assert.equal(result.alive, false);
    assert.equal(result.code, 'timeout');
  });

  it('serves repeated calls from the TTL cache without re-probing', async () => {
    const transport = fakeTransport(async () => 'SHA256:fp');
    const check = createLivenessChecker(transport, { ttlMs: 60_000 });
    const host = { id: 'h1', hostname: '10.0.0.1', port: 22, username: 'test' };
    await check(host);
    await check(host);
    await check(host);
    assert.equal(transport.calls.length, 1, 'the TTL cache must absorb repeated polls');
  });

  it('deduplicates concurrent probes for the same host', async () => {
    let resolveProbe!: (value: string) => void;
    const transport = fakeTransport(() => new Promise<string>((res) => { resolveProbe = res; }));
    const check = createLivenessChecker(transport);
    const host = { id: 'h1', hostname: '10.0.0.1', port: 22, username: 'test' };
    const a = check(host); const b = check(host);
    resolveProbe('SHA256:fp');
    await Promise.all([a, b]);
    assert.equal(transport.calls.length, 1, 'concurrent polls must share one probe');
  });
});

describe('GET /api/hosts/:id/liveness (route)', () => {
  const appDeps = { store: new MemoryStore(MK), transport: new FakeTransport(), sftpTransport: new FakeSftpTransport() };
  const config = resolveConfig({ REMOTEDECK_MASTER_KEY: MK, REMOTEDECK_API_TOKEN: VALID_TOKEN });
  let hostId: string;
  let close: () => Promise<void>;
  let app: import('fastify').FastifyInstance;
  before(async () => {
    const handle = createApp({ ...appDeps, config, livenessTransport: fakeTransport(async () => 'SHA256:fp') }, { logger: false });
    await handle.app.ready();
    const host = handle.store.createHost({ name: 'live-host', hostname: '127.0.0.1', port: 22, username: 'test', credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    hostId = host.id;
    app = handle.app;
    close = () => handle.app.close();
  });
  after(async () => { await close(); });

  it('returns alive=true for a reachable host', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/hosts/${hostId}/liveness`, headers: AUTH });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().data.alive, true);
  });

  it('requires authentication (401)', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/hosts/${hostId}/liveness` });
    assert.equal(res.statusCode, 401);
  });

  it('returns 404 for an unknown host', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/hosts/no-such-host/liveness', headers: AUTH });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, 'not_found');
  });
});
