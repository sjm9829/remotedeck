// DELETE /api/hosts/:id over the real HTTP layer.
//
// Contract under test: terminal session history never blocks deletion; a live
// session returns 409 unless `closeSessions=true` closes it first; the deleted
// host leaves no session rows behind; an unknown host is 404.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { resolveConfig, MIN_API_TOKEN_LENGTH } from '../config.js';
import { createApp, type AppHandle } from '../app.js';
import { MemoryStore } from '@remotedeck/core/store';
import { FakeTransport } from '@remotedeck/core/session/transport';
import { FakeSftpTransport } from '@remotedeck/core/session/sftp-transport';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_TOKEN = 'a'.repeat(MIN_API_TOKEN_LENGTH + 8);
const AUTH = { authorization: `Bearer ${VALID_TOKEN}` };
const FP = 'SHA256:FakeHostKey';

interface Ctx { app: FastifyInstance; close: () => Promise<void>; handle: AppHandle; store: MemoryStore; }

async function build(): Promise<Ctx> {
  const store = new MemoryStore(MK);
  const transport = new FakeTransport();
  transport.setFingerprint({ host: '127.0.0.1', port: 22, username: 'tester' }, FP);
  const config = resolveConfig({ REMOTEDECK_MASTER_KEY: MK, REMOTEDECK_API_TOKEN: VALID_TOKEN });
  const handle = createApp({ store, transport, sftpTransport: new FakeSftpTransport({ fingerprint: FP }), config }, { logger: false });
  await handle.app.ready();
  return { app: handle.app, close: () => handle.app.close(), handle, store };
}

function makeHost(store: MemoryStore, name: string) {
  return store.createHost({ name, hostname: '127.0.0.1', port: 22, username: 'tester', credentialId: null, tags: [], hostKeyFingerprint: FP, hostKeyTrusted: true });
}

describe('DELETE /api/hosts/:id', () => {
  let ctx: Ctx;
  before(async () => { ctx = await build(); });
  after(async () => { await ctx.close(); });

  it('deletes a host whose only sessions are closed history', async () => {
    const host = makeHost(ctx.store, 'history-only');
    const session = await ctx.handle.manager.createSession({ hostId: host.id });
    await ctx.handle.manager.closeSession(session.session.id);

    const res = await ctx.app.inject({ method: 'DELETE', url: `/api/hosts/${host.id}`, headers: AUTH });
    assert.equal(res.statusCode, 204);
    assert.equal(ctx.store.getHost(host.id), null);
    assert.equal(ctx.store.listSessions().filter((s) => s.hostId === host.id).length, 0);
  });

  it('refuses a live session, then closes it when closeSessions=true', async () => {
    const host = makeHost(ctx.store, 'live-session');
    const created = await ctx.handle.manager.createSession({ hostId: host.id });
    assert.equal(created.session.state, 'active');

    const refused = await ctx.app.inject({ method: 'DELETE', url: `/api/hosts/${host.id}`, headers: AUTH });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().error.code, 'conflict');
    assert.notEqual(ctx.store.getHost(host.id), null);

    const forced = await ctx.app.inject({ method: 'DELETE', url: `/api/hosts/${host.id}?closeSessions=true`, headers: AUTH });
    assert.equal(forced.statusCode, 204);
    assert.equal(ctx.store.getHost(host.id), null);
    assert.equal(ctx.store.listSessions().filter((s) => s.hostId === host.id).length, 0);
    assert.equal(ctx.handle.manager.getState(created.session.id), 'closed');
  });

  it('returns 404 for an unknown host', async () => {
    const res = await ctx.app.inject({ method: 'DELETE', url: '/api/hosts/does-not-exist', headers: AUTH });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, 'not_found');
  });

  it('requires authentication', async () => {
    const host = makeHost(ctx.store, 'auth-check');
    const res = await ctx.app.inject({ method: 'DELETE', url: `/api/hosts/${host.id}` });
    assert.equal(res.statusCode, 401);
    assert.notEqual(ctx.store.getHost(host.id), null);
  });
});
