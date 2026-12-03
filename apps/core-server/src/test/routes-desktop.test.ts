// Desktop (rdp/vnc) REST + manager tests: protocol default ports, options
// validation, SSH-only API blocking (sessions/sftp/trust), desktop session
// lifecycle REST and DesktopSessionManager behavior.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, MIN_API_TOKEN_LENGTH } from '../config.js';
import { createApp, type AppHandle } from '../app.js';
import { MemoryStore } from '@remotedeck/core/store';
import { FakeTransport } from '@remotedeck/core/session/transport';
import { FakeSftpTransport } from '@remotedeck/core/session/sftp-transport';
import { DesktopSessionManager } from '../desktop/desktop-manager.js';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_TOKEN = 'a'.repeat(MIN_API_TOKEN_LENGTH + 8);
const AUTH = { authorization: `Bearer ${VALID_TOKEN}` };

interface Ctx {
  app: AppHandle['app'];
  store: MemoryStore;
  desktopManager: DesktopSessionManager;
  rdpHostId: string;
  sshHostId: string;
  close: () => Promise<void>;
}

async function build(): Promise<Ctx> {
  const store = new MemoryStore(MK);
  const config = resolveConfig({ REMOTEDECK_MASTER_KEY: MK, REMOTEDECK_API_TOKEN: VALID_TOKEN });
  const handle = createApp({ store, transport: new FakeTransport(), sftpTransport: new FakeSftpTransport(), config }, { logger: false });
  await handle.app.ready();
  const rdpHost = store.createHost({
    name: 'win', hostname: '10.0.0.5', port: 3389, username: 'admin',
    protocol: 'rdp', options: { security: 'tls' },
    credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
  });
  const sshHost = store.createHost({
    name: 'linux', hostname: '10.0.0.6', port: 22, username: 'root',
    credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
  });
  return { app: handle.app, store, desktopManager: handle.desktopManager, rdpHostId: rdpHost.id, sshHostId: sshHost.id, close: () => handle.app.close() };
}

describe('desktop REST + SSH-only API blocking', () => {
  let ctx: Ctx;
  before(async () => { ctx = await build(); });
  after(async () => { await ctx.close(); });

  it('defaults the port per protocol: rdp 3389, vnc 5900, ssh 22', async () => {
    const rdp = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'w', hostname: 'h1', user: 'u', protocol: 'rdp' } });
    assert.equal(rdp.statusCode, 201);
    assert.equal(rdp.json().data.port, 3389);
    const vnc = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'm', hostname: 'h2', user: 'u', protocol: 'vnc' } });
    assert.equal(vnc.statusCode, 201);
    assert.equal(vnc.json().data.port, 5900);
    const ssh = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'l', hostname: 'h3', user: 'u', protocol: 'ssh' } });
    assert.equal(ssh.statusCode, 201);
    assert.equal(ssh.json().data.port, 22);
  });

  it('rejects an invalid protocol with 400', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'w', hostname: 'h', user: 'u', protocol: 'telnet' } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'bad_request');
  });

  it('keeps whitelisted options and rejects unknown keys / wrong types with 400', async () => {
    const ok = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'w', hostname: 'h', user: 'u', protocol: 'rdp', options: { domain: 'CORP', security: 'nla', ignoreCert: true, clipboard: false } } });
    assert.equal(ok.statusCode, 201);
    assert.deepEqual(ok.json().data.options, { domain: 'CORP', security: 'nla', ignoreCert: true, clipboard: false });

    const unknownKey = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'w', hostname: 'h', user: 'u', protocol: 'rdp', options: { colorDepth: 24 } } });
    assert.equal(unknownKey.statusCode, 400);
    const badType = await ctx.app.inject({ method: 'POST', url: '/api/hosts', headers: AUTH, payload: { name: 'w', hostname: 'h', user: 'u', protocol: 'vnc', options: { ignoreCert: 'yes' } } });
    assert.equal(badType.statusCode, 400);
    const longDomain = await ctx.app.inject({ method: 'PATCH', url: `/api/hosts/${ctx.rdpHostId}`, headers: AUTH, payload: { options: { domain: 'x'.repeat(256) } } });
    assert.equal(longDomain.statusCode, 400);
  });

  it('blocks POST /api/sessions for a desktop host with 400', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'bad_request');
    assert.equal(res.json().error.message, 'host protocol is not ssh');
  });

  it('blocks SFTP session creation for a desktop host with 400', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/sftp/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, rootPath: '/root' } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.message, 'host protocol is not ssh');
  });

  it('still allows the SSH-only APIs for ssh hosts', async () => {
    const sftp = await ctx.app.inject({ method: 'POST', url: '/api/sftp/sessions', headers: AUTH, payload: { hostId: ctx.sshHostId, rootPath: '/root' } });
    assert.notEqual(sftp.statusCode, 400);
  });

  it('creates a desktop session (201, pending) and validates the payload', async () => {
    const ok = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, width: 1920, height: 1080 } });
    assert.equal(ok.statusCode, 201);
    const data = ok.json().data;
    assert.equal(data.hostId, ctx.rdpHostId);
    assert.equal(data.protocol, 'rdp');
    assert.equal(data.state, 'pending');
    assert.ok(data.id);

    const missingHost = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { width: 800, height: 600 } });
    assert.equal(missingHost.statusCode, 400);
    const unknownHost = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: 'nope', width: 800, height: 600 } });
    assert.equal(unknownHost.statusCode, 404);
    const badWidth = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, width: 100, height: 600 } });
    assert.equal(badWidth.statusCode, 400);
    const badDpi = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, width: 800, height: 600, dpi: 500 } });
    assert.equal(badDpi.statusCode, 400);
  });

  it('refuses a desktop session on an ssh host (400)', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.sshHostId, width: 800, height: 600 } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.message, 'host protocol is not a desktop protocol (rdp|vnc)');
  });

  it('issues a ws-ticket for an existing desktop session and 404s an unknown one', async () => {
    const created = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, width: 800, height: 600 } });
    const id = created.json().data.id;
    const ticket = await ctx.app.inject({ method: 'POST', url: `/api/desktop/sessions/${id}/ws-ticket`, headers: AUTH, payload: {} });
    assert.equal(ticket.statusCode, 200);
    const body = ticket.json().data;
    assert.equal(body.sessionId, id);
    assert.equal(body.role, 'writer');
    assert.ok(body.ticket);
    assert.ok(body.expiresAt);

    const missing = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions/no-such-id/ws-ticket', headers: AUTH, payload: {} });
    assert.equal(missing.statusCode, 404);
  });

  it('lists desktop sessions and deletes one (204, then 404)', async () => {
    const created = await ctx.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: ctx.rdpHostId, width: 800, height: 600 } });
    const id = created.json().data.id;
    const list = await ctx.app.inject({ method: 'GET', url: '/api/desktop/sessions', headers: AUTH });
    assert.equal(list.statusCode, 200);
    assert.ok(list.json().data.some((s: any) => s.id === id));
    assert.ok(!JSON.stringify(list.json()).includes('password'));

    const del = await ctx.app.inject({ method: 'DELETE', url: `/api/desktop/sessions/${id}`, headers: AUTH });
    assert.equal(del.statusCode, 204);
    const again = await ctx.app.inject({ method: 'DELETE', url: `/api/desktop/sessions/${id}`, headers: AUTH });
    assert.equal(again.statusCode, 404);
  });
});

describe('DesktopSessionManager behavior', () => {
  it('closes the first session when a second one is created for the same host', () => {
    const store = new MemoryStore(MK);
    store.createHost({ name: 'win', hostname: '10.0.0.5', port: 3389, username: 'admin', protocol: 'rdp', options: {}, credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const manager = new DesktopSessionManager({ store, guacd: { host: '127.0.0.1', port: 4822 } });
    const first = manager.create({ hostId: store.listHosts()[0]!.id, width: 800, height: 600 });
    const second = manager.create({ hostId: store.listHosts()[0]!.id, width: 800, height: 600 });
    assert.equal(manager.get(first.id), null, 'the previous session for the host must be torn down');
    assert.equal(manager.get(second.id)!.state, 'pending');
  });

  it('rejects an unknown host (not_found) and an ssh host (bad_request)', () => {
    const store = new MemoryStore(MK);
    const manager = new DesktopSessionManager({ store, guacd: { host: '127.0.0.1', port: 4822 } });
    assert.throws(() => manager.create({ hostId: 'gone', width: 800, height: 600 }), (e: any) => e.code === 'not_found');
    const ssh = store.createHost({ name: 'l', hostname: 'h', port: 22, username: 'u', credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    assert.throws(() => manager.create({ hostId: ssh.id, width: 800, height: 600 }), (e: any) => e.code === 'bad_request');
  });

  it('cleans up a pending session that never gets a WebSocket', async () => {
    const store = new MemoryStore(MK);
    const host = store.createHost({ name: 'win', hostname: '10.0.0.5', port: 3389, username: 'admin', protocol: 'vnc', options: {}, credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const manager = new DesktopSessionManager({ store, guacd: { host: '127.0.0.1', port: 4822 }, pendingTimeoutMs: 30 });
    const session = manager.create({ hostId: host.id, width: 800, height: 600 });
    assert.equal(manager.get(session.id)!.state, 'pending');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(manager.get(session.id), null, 'an unattached pending session must be garbage collected');
  });

  it('closeHost closes every session of a host and leaves others alone', () => {
    const store = new MemoryStore(MK);
    const hostA = store.createHost({ name: 'a', hostname: '10.0.0.1', port: 3389, username: 'u', protocol: 'rdp', options: {}, credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const hostB = store.createHost({ name: 'b', hostname: '10.0.0.2', port: 5900, username: 'u', protocol: 'vnc', options: {}, credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const manager = new DesktopSessionManager({ store, guacd: { host: '127.0.0.1', port: 4822 } });
    const a = manager.create({ hostId: hostA.id, width: 800, height: 600 });
    const b = manager.create({ hostId: hostB.id, width: 800, height: 600 });
    manager.closeHost(hostA.id);
    assert.equal(manager.get(a.id), null);
    assert.ok(manager.get(b.id));
  });
});
