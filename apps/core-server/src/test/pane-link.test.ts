import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { resolveConfig, MIN_API_TOKEN_LENGTH, type ResolvedConfig } from '../config.js';
import { createApp, type AppHandle } from '../app.js';
import { MemoryStore } from '@remotedeck/core/store';
import { FakeTransport, FakeShellHandle } from '@remotedeck/core/session/transport';
import { FakeSftpTransport } from '@remotedeck/core/session/sftp-transport';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_TOKEN = 'a'.repeat(MIN_API_TOKEN_LENGTH + 8);
const auth = { authorization: `Bearer ${VALID_TOKEN}` };
const G = 'g1';

let ctx: { handle: AppHandle; close: () => Promise<void> };
let app: FastifyInstance;
let s1: string, s2: string, s3: string, s4: string;

async function createSession(hostname: string): Promise<string> {
  const store = ctx.handle.store as MemoryStore;
  const transport = ctx.handle.transport as FakeTransport;
  const host = store.createHost({ name: hostname, hostname, port: 22, username: 'root', credentialId: null, tags: [], hostKeyFingerprint: 'SHA256:aaa', hostKeyTrusted: true });
  transport.setFingerprint({ host: hostname, port: 22, username: 'root' }, 'SHA256:aaa');
  const { session } = await ctx.handle.manager.createSession({ hostId: host.id });
  return session.id;
}

async function upsert(sessionId: string, alias: string) {
  const res = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/members/${sessionId}`, headers: auth, payload: { alias } });
  assert.equal(res.statusCode, 200);
  return res.json().data;
}

before(async () => {
  const config: ResolvedConfig = resolveConfig({ REMOTEDECK_MASTER_KEY: MK, REMOTEDECK_API_TOKEN: VALID_TOKEN });
  const handle = createApp(
    { store: new MemoryStore(MK), transport: new FakeTransport(), sftpTransport: new FakeSftpTransport(), config },
    { logger: false, idleTimeoutMs: 0 },
  );
  await handle.app.ready();
  ctx = { handle, close: () => handle.app.close() };
  app = handle.app;
  s1 = await createSession('p1.example');
  s2 = await createSession('p2.example');
  s3 = await createSession('p3.example');
  s4 = await createSession('p4.example');
  await upsert(s1, 'alpha');
  await upsert(s2, 'beta');
  await upsert(s3, 'gamma');
});

after(async () => { await ctx.close(); });

describe('link group & member management', () => {
  it('snapshot lists members with defaults', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/link/groups/${G}`, headers: auth });
    assert.equal(res.statusCode, 200);
    const snap = res.json().data;
    assert.equal(snap.groupId, G);
    assert.equal(snap.paused, false);
    assert.deepEqual(snap.members.map((m: any) => m.alias).sort(), ['alpha', 'beta', 'gamma']);
    const alpha = snap.members.find((m: any) => m.alias === 'alpha');
    assert.equal(alpha.role, 'agent');
    assert.equal(alpha.status, 'active');
    assert.equal(alpha.note, '');
    assert.deepEqual(snap.edges, []);
  });

  it('upsert normalizes alias (trim) and updates fields', async () => {
    const m = await upsert(s1, '  alpha  ');
    assert.equal(m.alias, 'alpha');
    const upd = await upsert(s2, 'beta');
    assert.ok(upd.updatedAt);
  });

  it('rejects empty and over-long aliases (400)', async () => {
    const empty = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/members/${s1}`, headers: auth, payload: { alias: '   ' } });
    assert.equal(empty.statusCode, 400);
    const long = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/members/${s1}`, headers: auth, payload: { alias: 'x'.repeat(41) } });
    assert.equal(long.statusCode, 400);
  });

  it('rejects duplicate alias in the same group (409 conflict)', async () => {
    const res = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/members/${s3}`, headers: auth, payload: { alias: 'alpha' } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, 'conflict');
  });

  it('removing a member drops it, incident edges and its token', async () => {
    await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s3, toSessionId: s2, permission: 'read' } });
    const tok = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s3}/token`, headers: auth })).json().data.token;
    const del = await app.inject({ method: 'DELETE', url: `/api/link/groups/${G}/members/${s3}`, headers: auth });
    assert.equal(del.statusCode, 200);
    const snap = (await app.inject({ method: 'GET', url: `/api/link/groups/${G}`, headers: auth })).json().data;
    assert.ok(!snap.members.some((m: any) => m.sessionId === s3));
    assert.ok(!snap.edges.some((e: any) => e.fromSessionId === s3 || e.toSessionId === s3));
    const peer = await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${tok}` } });
    assert.equal(peer.statusCode, 401, 'removed member token must be revoked');
    await upsert(s3, 'gamma'); // restore for later tests
  });
});

describe('link edges & permission helpers', () => {
  it('sets and removes edges; null permission deletes', async () => {
    const set = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, permission: 'read' } });
    assert.equal(set.statusCode, 200);
    assert.ok(set.json().data.edges.some((e: any) => e.fromSessionId === s1 && e.toSessionId === s2 && e.permission === 'read'));
    const rm = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, permission: null } });
    assert.equal(rm.statusCode, 200);
    assert.ok(!rm.json().data.edges.some((e: any) => e.fromSessionId === s1));
  });

  it('rejects self edges (400) and unknown members (404)', async () => {
    const self = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s1, permission: 'read' } });
    assert.equal(self.statusCode, 400);
    const unknown = await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s4, permission: 'read' } });
    assert.equal(unknown.statusCode, 404);
    assert.equal(unknown.json().error.code, 'not_found');
  });
});

describe('scoped link-token auth isolation', () => {
  it('issues a 64-hex token and allows /api/link/peer/* only', async () => {
    const t = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    assert.match(t.token, /^[0-9a-f]{64}$/);
    assert.equal(t.groupId, G);
    assert.equal(t.sessionId, s1);
    assert.equal(t.alias, 'alpha');

    const peers = await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${t.token}` } });
    assert.equal(peers.statusCode, 200);
    const list = peers.json().data;
    assert.deepEqual(list.map((p: any) => p.alias), [], 'no edges yet: no visible peers');

    assert.equal((await app.inject({ method: 'GET', url: '/api/hosts', headers: { authorization: `Bearer ${t.token}` } })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: `/api/link/groups/${G}`, headers: { authorization: `Bearer ${t.token}` } })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/api/link/peer/peers' })).statusCode, 401, 'peer routes require a link token');
  });

  it('re-issuing a token revokes the previous one', async () => {
    const first = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data.token;
    const second = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data.token;
    assert.notEqual(first, second);
    assert.equal((await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${first}` } })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${second}` } })).statusCode, 200);
  });
});

describe('permission enforcement over peer routes', () => {
  it('read edge: caller reads target output but cannot send to it', async () => {
    await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, permission: 'read' } });
    const t = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const peers = (await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${t.token}` } })).json().data;
    const beta = peers.find((p: any) => p.alias === 'beta');
    assert.ok(beta);
    assert.equal(beta.canRead, true);
    assert.equal(beta.canSend, false);
    assert.ok(!peers.some((p: any) => p.alias === 'gamma'), 'unlinked peer is not visible');

    const out = await app.inject({ method: 'GET', url: '/api/link/peer/output/beta', headers: { authorization: `Bearer ${t.token}` } });
    assert.equal(out.statusCode, 200);
    assert.equal(typeof out.json().data.output, 'string');

    const send = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${t.token}` }, payload: { body: 'hello' } });
    assert.equal(send.statusCode, 403);
    assert.equal(send.json().error.code, 'forbidden');
  });

  it('send edge: caller can send but cannot read output', async () => {
    await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s2, toSessionId: s1, permission: 'send' } });
    const t = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s2}/token`, headers: auth })).json().data;
    const send = await app.inject({ method: 'POST', url: '/api/link/peer/send/alpha', headers: { authorization: `Bearer ${t.token}` }, payload: { body: 'ping from beta' } });
    assert.equal(send.statusCode, 200);
    assert.equal(send.json().data.kind, 'message');
    const out = await app.inject({ method: 'GET', url: '/api/link/peer/output/alpha', headers: { authorization: `Bearer ${t.token}` } });
    assert.equal(out.statusCode, 403);
    assert.equal(out.json().error.code, 'forbidden');
  });

  it('unknown target alias is 404, invalid alias chars fine', async () => {
    const t = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const out = await app.inject({ method: 'GET', url: '/api/link/peer/output/nope', headers: { authorization: `Bearer ${t.token}` } });
    assert.equal(out.statusCode, 404);
  });
});

describe('pause kill-switch', () => {
  it('pausing blocks peer send/output and manual pty with 409', async () => {
    await app.inject({ method: 'POST', url: `/api/link/groups/${G}/pause`, headers: auth, payload: { paused: true } });
    const t = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const send = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${t.token}` }, payload: { body: 'hello' } });
    assert.equal(send.statusCode, 409);
    assert.equal(send.json().error.code, 'conflict');
    const out = await app.inject({ method: 'GET', url: '/api/link/peer/output/beta', headers: { authorization: `Bearer ${t.token}` } });
    assert.equal(out.statusCode, 409);
    const pty = await app.inject({ method: 'POST', url: `/api/link/groups/${G}/send-pty`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, text: 'echo blocked' } });
    assert.equal(pty.statusCode, 409);
    const un = await app.inject({ method: 'POST', url: `/api/link/groups/${G}/pause`, headers: auth, payload: { paused: false } });
    assert.equal(un.statusCode, 200);
    assert.equal(un.json().data.paused, false);
  });
});

describe('mailbox delivery, inbox query, pty injection, output tail', () => {
  it('delivers messages to the target inbox and honors sinceId', async () => {
    await app.inject({ method: 'PUT', url: `/api/link/groups/${G}/edges`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, permission: 'bidirectional' } });
    const a = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const b = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s2}/token`, headers: auth })).json().data;
    const sent = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${a.token}` }, payload: { body: 'run the checks', kind: 'task' } });
    assert.equal(sent.statusCode, 200);
    const msg = sent.json().data;
    assert.equal(msg.fromAlias, 'alpha');
    assert.equal(msg.toAlias, 'beta');
    assert.equal(msg.kind, 'task');

    const inbox = (await app.inject({ method: 'GET', url: '/api/link/peer/inbox', headers: { authorization: `Bearer ${b.token}` } })).json().data;
    assert.ok(inbox.some((m: any) => m.id === msg.id));
    assert.ok(inbox.every((m: any) => m.toSessionId === s2), 'inbox contains only messages addressed to the caller');

    const after = (await app.inject({ method: 'GET', url: `/api/link/peer/inbox?sinceId=${msg.id}`, headers: { authorization: `Bearer ${b.token}` } })).json().data;
    assert.ok(!after.some((m: any) => m.id === msg.id), 'sinceId excludes older messages');
  });

  it('pty injection writes the PTY without stealing the writer lease', async () => {
    const att = { id: 'test-writer', role: 'writer' as const, send: () => {} };
    ctx.handle.manager.attach(s2, att);
    assert.equal(ctx.handle.manager.writerOf(s2), 'test-writer');

    const a = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const b = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s2}/token`, headers: auth })).json().data;
    const sent = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${a.token}` }, payload: { body: 'echo hi-pty', pty: true, submit: true } });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().data.kind, 'pty');

    const shell = ctx.handle.manager.getShell(s2) as FakeShellHandle;
    assert.ok(shell.writes.includes('echo hi-pty\n'), 'submit appends a newline to the injected text');
    assert.equal(ctx.handle.manager.writerOf(s2), 'test-writer', 'injectInput must not change the writer lease');

    const inbox = (await app.inject({ method: 'GET', url: '/api/link/peer/inbox', headers: { authorization: `Bearer ${b.token}` } })).json().data;
    assert.ok(inbox.some((m: any) => m.kind === 'pty' && m.body === 'echo hi-pty'));

    ctx.handle.manager.detach('test-writer');
  });

  it('manual pty (management route) injects and records a pty message', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/link/groups/${G}/send-pty`, headers: auth, payload: { fromSessionId: s1, toSessionId: s2, text: 'echo manual', submit: false } });
    assert.equal(res.statusCode, 200);
    const shell = ctx.handle.manager.getShell(s2) as FakeShellHandle;
    assert.ok(shell.writes.includes('echo manual'));
    const snap = (await app.inject({ method: 'GET', url: `/api/link/groups/${G}`, headers: auth })).json().data;
    assert.ok(snap.recentMessages.some((m: any) => m.kind === 'pty' && m.body === 'echo manual'));
  });

  it('peer output tail is ANSI-stripped, CRLF-normalized and line-clamped', async () => {
    const shell = ctx.handle.manager.getShell(s2) as FakeShellHandle;
    shell.emitOutput('\x1b[31merror: red\x1b[0m\r\nline two\x1b]0;title\x07\r\nlast line');
    const a = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const out = await app.inject({ method: 'GET', url: '/api/link/peer/output/beta?lines=3', headers: { authorization: `Bearer ${a.token}` } });
    assert.equal(out.statusCode, 200);
    const output = out.json().data.output;
    assert.ok(!output.includes('\x1b'), 'ANSI escapes must be stripped');
    assert.ok(!output.includes('\r'), 'CRLF must be normalized');
    assert.ok(output.includes('error: red'));
    const tail = output.split('\n');
    assert.equal(tail.length, 3);
    assert.equal(tail[tail.length - 1], 'last line');
    const one = (await app.inject({ method: 'GET', url: '/api/link/peer/output/beta?lines=1', headers: { authorization: `Bearer ${a.token}` } })).json().data.output;
    assert.equal(one, 'last line');
  });

  it('rejects invalid body sizes (400) and unknown lines param (400)', async () => {
    const a = (await app.inject({ method: 'POST', url: `/api/link/groups/${G}/members/${s1}/token`, headers: auth })).json().data;
    const empty = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${a.token}` }, payload: { body: '' } });
    assert.equal(empty.statusCode, 400);
    const long = await app.inject({ method: 'POST', url: '/api/link/peer/send/beta', headers: { authorization: `Bearer ${a.token}` }, payload: { body: 'x'.repeat(4097) } });
    assert.equal(long.statusCode, 400);
    const lines = await app.inject({ method: 'GET', url: '/api/link/peer/output/beta?lines=0', headers: { authorization: `Bearer ${a.token}` } });
    assert.equal(lines.statusCode, 400);
  });
});

describe('ssh reverse tunnel', () => {
  const tokenUrl = (sessionId: string) => `/api/link/groups/${G}/members/${sessionId}/token`;

  it('token returns tunnelUrl, reuses the existing tunnel, and closes it on member removal', async () => {
    await upsert(s4, 'delta');
    const shell = ctx.handle.manager.getShell(s4) as FakeShellHandle;
    let calls = 0;
    let closeCalls = 0;
    shell.reverseTunnelImpl = async (targetHost, targetPort) => {
      calls++;
      assert.equal(targetHost, '127.0.0.1');
      assert.ok(Number.isInteger(targetPort) && targetPort > 0);
      return { remotePort: 45678, close: () => { closeCalls++; } };
    };

    const first = (await app.inject({ method: 'POST', url: tokenUrl(s4), headers: auth })).json().data;
    assert.equal(first.tunnelUrl, 'http://127.0.0.1:45678');
    assert.equal(calls, 1);

    const second = (await app.inject({ method: 'POST', url: tokenUrl(s4), headers: auth })).json().data;
    assert.equal(second.tunnelUrl, 'http://127.0.0.1:45678', 'second token call reuses the tunnel');
    assert.equal(calls, 1, 'reverse tunnel factory must be called once');

    const del = await app.inject({ method: 'DELETE', url: `/api/link/groups/${G}/members/${s4}`, headers: auth });
    assert.equal(del.statusCode, 200);
    assert.equal(closeCalls, 1, 'removing the member must close the tunnel');
  });

  it('token returns tunnelUrl: null when the transport does not support or rejects the tunnel', async () => {
    // s3 has no reverseTunnelImpl set -> openReverseTunnel throws not_supported
    const unsupported = (await app.inject({ method: 'POST', url: tokenUrl(s3), headers: auth })).json().data;
    assert.equal(unsupported.tunnelUrl, null);

    // remote server refuses forwarding (e.g. AllowTcpForwarding no)
    const shell = ctx.handle.manager.getShell(s3) as FakeShellHandle;
    shell.reverseTunnelImpl = async () => {
      const e = new Error('connect failed: forward request denied');
      (e as any).code = 'failure';
      throw e;
    };
    const rejected = (await app.inject({ method: 'POST', url: tokenUrl(s3), headers: auth })).json().data;
    assert.equal(rejected.tunnelUrl, null);
    // token itself is still issued and usable
    assert.match(rejected.token, /^[0-9a-f]{64}$/);
    const peers = await app.inject({ method: 'GET', url: '/api/link/peer/peers', headers: { authorization: `Bearer ${rejected.token}` } });
    assert.equal(peers.statusCode, 200);
  });

  it('closes the tunnel when the shell closes', async () => {
    const shell = ctx.handle.manager.getShell(s3) as FakeShellHandle;
    let closeCalls = 0;
    shell.reverseTunnelImpl = async () => ({ remotePort: 45679, close: () => { closeCalls++; } });
    const issued = (await app.inject({ method: 'POST', url: tokenUrl(s3), headers: auth })).json().data;
    assert.equal(issued.tunnelUrl, 'http://127.0.0.1:45679');

    shell.emitClose();
    assert.equal(closeCalls, 1, 'shell close must close the tunnel');
    // after the shell closed, no further tunnel can be created
    const after = (await app.inject({ method: 'POST', url: tokenUrl(s3), headers: auth })).json().data;
    assert.equal(after.tunnelUrl, null);
  });
});
