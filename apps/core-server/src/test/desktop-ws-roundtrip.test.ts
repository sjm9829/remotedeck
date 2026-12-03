// End-to-end desktop WS roundtrip against a scripted fake guacd (net.createServer):
// handshake order, connect value mapping (args scrambled), VERSION echo, tunnel
// uuid command, chunked guacd output, injection blocking, error passthrough,
// guacd-down behavior, password hygiene, tickets.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server, type Socket as TcpSocket } from 'node:net';
import { WebSocket } from 'ws';
import { resolveConfig, MIN_API_TOKEN_LENGTH } from '../config.js';
import { createApp, type AppHandle } from '../app.js';
import { MemoryStore } from '@remotedeck/core/store';
import { FakeTransport } from '@remotedeck/core/session/transport';
import { FakeSftpTransport } from '@remotedeck/core/session/sftp-transport';
import { encodeInstruction, GuacParser, type GuacInstruction } from '../desktop/guac-protocol.js';
import { DesktopSessionManager } from '../desktop/desktop-manager.js';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_TOKEN = 'a'.repeat(MIN_API_TOKEN_LENGTH + 8);
const AUTH = { authorization: `Bearer ${VALID_TOKEN}` };
const PASSWORD = 's3cret-pass';

// ---- fake guacd ---------------------------------------------------------------

class FakeGuacdConn {
  socket: TcpSocket;
  /** Instructions received from core-server. */
  instructions: GuacInstruction[] = [];
  /** Instructions this fake guacd sent (e.g. its `args` list). */
  sent: GuacInstruction[] = [];
  private parser = new GuacParser();
  private waiters: Array<{ test: (i: GuacInstruction) => boolean; resolve: (i: GuacInstruction) => void }> = [];

  constructor(socket: TcpSocket) {
    this.socket = socket;
    socket.on('data', (buf: Buffer) => {
      for (const instruction of this.parser.push(buf.toString('utf8'))) {
        this.instructions.push(instruction);
        this.waiters = this.waiters.filter((w) => {
          if (w.test(instruction)) { w.resolve(instruction); return false; }
          return true;
        });
      }
    });
  }

  write(text: string): void {
    // Record only well-formed complete sends; deliberate partial writes are skipped.
    try { this.sent.push(...new GuacParser().push(text)); } catch { /* not a full instruction */ }
    this.socket.write(text);
  }

  waitForInstruction(opcode: string, timeoutMs = 3_000): Promise<GuacInstruction> {
    const seen = this.instructions.find((i) => i.opcode === opcode);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`fake guacd: timeout waiting for '${opcode}'`)), timeoutMs);
      this.waiters.push({
        test: (i) => i.opcode === opcode,
        resolve: (i) => { clearTimeout(timer); resolve(i); },
      });
    });
  }

  countInstructions(opcode: string): number {
    return this.instructions.filter((i) => i.opcode === opcode).length;
  }
}

function startFakeGuacd(onConnection: (conn: FakeGuacdConn) => Promise<void>): Promise<{ port: number; close: () => Promise<void>; conns: FakeGuacdConn[] }> {
  const conns: FakeGuacdConn[] = [];
  const server: Server = createServer((socket) => {
    const conn = new FakeGuacdConn(socket);
    conns.push(conn);
    void onConnection(conn);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        port,
        conns,
        close: () => new Promise<void>((res) => { server.close(() => res()); }),
      });
    });
  });
}

/** Standard scripted handshake: args (scrambled) → ready, then optional body. */
function standardGuacd(): (conn: FakeGuacdConn) => Promise<void> {
  return async (conn) => {
    await conn.waitForInstruction('select');
    conn.write(encodeInstruction('args',
      'VERSION_1_5_0', 'security', 'hostname', 'port', 'username', 'password', 'domain',
      'ignore-cert', 'resize-method', 'enable-font-smoothing', 'server-layout',
      'disable-copy', 'disable-paste', 'color-depth', 'drive-path'));
    await conn.waitForInstruction('connect');
    conn.write(encodeInstruction('ready', '54321'));
  };
}

// ---- app setup ----------------------------------------------------------------

interface Setup {
  handle: AppHandle;
  wsPort: number;
  hostId: string;
  close: () => Promise<void>;
}

async function setup(guacdPort: number, opts: { withPassword?: boolean; readyTimeoutMs?: number } = {}): Promise<Setup> {
  const store = new MemoryStore(MK);
  let credentialId: string | null = null;
  if (opts.withPassword) {
    credentialId = store.createCredential({ name: 'pw', type: 'password', secret: PASSWORD, keyPath: null }).id;
  }
  const host = store.createHost({
    name: 'win', hostname: '10.9.9.9', port: 3389, username: 'winadmin',
    protocol: 'rdp', options: { security: 'nla' }, credentialId,
    tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
  });
  const config = resolveConfig({
    REMOTEDECK_MASTER_KEY: MK, REMOTEDECK_API_TOKEN: VALID_TOKEN,
    REMOTEDECK_GUACD_HOST: '127.0.0.1', REMOTEDECK_GUACD_PORT: String(guacdPort),
  });
  const desktopManager = opts.readyTimeoutMs ? new DesktopSessionManager({ store, guacd: config.guacd, readyTimeoutMs: opts.readyTimeoutMs }) : undefined;
  const handle = createApp({ store, transport: new FakeTransport(), sftpTransport: new FakeSftpTransport(), config, desktopManager }, { logger: false });
  await handle.app.ready();
  handle.attachWebSocketServer();
  handle.attachDesktopWebSocketServer();
  await handle.app.listen({ port: 0 });
  const wsPort = (handle.app.server.address() as { port: number }).port;
  return { handle, wsPort, hostId: host.id, close: () => handle.app.close() };
}

async function createSession(setup_: Setup, size: { width: number; height: number; dpi?: number } = { width: 1280, height: 800 }): Promise<string> {
  const res = await setup_.handle.app.inject({ method: 'POST', url: '/api/desktop/sessions', headers: AUTH, payload: { hostId: setup_.hostId, ...size } });
  assert.equal(res.statusCode, 201);
  return res.json().data.id;
}

async function issueTicket(setup_: Setup, sessionId: string): Promise<string> {
  const res = await setup_.handle.app.inject({ method: 'POST', url: `/api/desktop/sessions/${sessionId}/ws-ticket`, headers: AUTH, payload: {} });
  assert.equal(res.statusCode, 200);
  return res.json().data.ticket;
}

function connectWs(url: string, ticket: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, ['remotedeck.v1.' + ticket]);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

function waitFor(pred: () => boolean, timeoutMs = 2_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (pred()) { resolve(); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error('condition not met in time')); return; }
      setTimeout(tick, 20);
    };
    tick();
  });
}

function delay(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

// ---- tests --------------------------------------------------------------------

describe('desktop WS roundtrip (fake guacd)', () => {
  it('runs the handshake in order, maps connect values, echoes VERSION and sends the tunnel uuid', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      client.on('message', (data) => messages.push(data.toString()));

      // First server message must be the tunnel-internal uuid command.
      await waitFor(() => messages.length >= 1);
      assert.equal(messages[0], `0.,${sessionId.length}.${sessionId};`);

      // Handshake order and value mapping on the guacd side.
      const active = guacd.conns[guacd.conns.length - 1];
      assert.ok(active, 'the fake guacd must have accepted a connection');
      const select = await active.waitForInstruction('select');
      assert.deepEqual(select.args, ['rdp']);
      await active.waitForInstruction('connect');

      const opcodes = active.instructions.map((i) => i.opcode);
      assert.deepEqual(opcodes.slice(0, 7), ['select', 'size', 'audio', 'video', 'image', 'timezone', 'connect'],
        'handshake instructions must arrive in the scripted order');
      const size = active.instructions.find((i) => i.opcode === 'size')!;
      assert.deepEqual(size.args, ['1280', '800', '96']);
      assert.deepEqual(active.instructions.find((i) => i.opcode === 'audio')!.args, []);
      assert.deepEqual(active.instructions.find((i) => i.opcode === 'image')!.args, ['image/png', 'image/jpeg', 'image/webp']);
      assert.deepEqual(active.instructions.find((i) => i.opcode === 'timezone')!.args, ['Asia/Seoul']);

      const argsCmd = active.sent.find((i) => i.opcode === 'args');
      const connect = active.instructions.find((i) => i.opcode === 'connect')!;
      const mapping: Record<string, string> = {};
      argsCmd!.args.forEach((name, idx) => { mapping[name] = connect.args[idx] ?? ''; });
      assert.equal(mapping['VERSION_1_5_0'], 'VERSION_1_5_0', 'the announced version must be echoed');
      assert.equal(mapping['hostname'], '10.9.9.9');
      assert.equal(mapping['port'], '3389');
      assert.equal(mapping['username'], 'winadmin');
      assert.equal(mapping['password'], '', 'no credential => empty password');
      assert.equal(mapping['security'], 'nla');
      assert.equal(mapping['ignore-cert'], 'true');
      assert.equal(mapping['resize-method'], 'display-update');
      assert.equal(mapping['enable-font-smoothing'], 'true');
      assert.equal(mapping['server-layout'], 'ko-kr-qwerty');
      assert.equal(mapping['color-depth'], '', 'vnc-style empty option stays empty');
      assert.equal(mapping['drive-path'], '', 'unmapped names become empty strings');

      client.close();
      await delay(50);
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('delivers the resolved password only inside the connect instruction', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port, { withPassword: true });
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      client.on('message', (data) => messages.push(data.toString()));
      await waitFor(() => messages.length >= 1);

      const active = guacd.conns[guacd.conns.length - 1];
      const connect = await active.waitForInstruction('connect');
      const argsCmd = active.sent.find((i) => i.opcode === 'args')!;
      const mapping: Record<string, string> = {};
      argsCmd.args.forEach((name, idx) => { mapping[name] = connect.args[idx] ?? ''; });
      assert.equal(mapping['password'], PASSWORD, 'the decrypted password must reach guacd');
      client.close();
      await delay(50);
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('relays only COMPLETE guacd instructions even when TCP splits them', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      client.on('message', (data) => messages.push(data.toString()));
      await waitFor(() => messages.length >= 1); // uuid

      const active = guacd.conns[guacd.conns.length - 1];
      await active.waitForInstruction('connect');
      active.write('3.png,4.ab'); // partial instruction…
      await delay(80);
      assert.ok(!messages.some((m) => m.includes('3.png')), 'no partial frame may reach the client');
      active.write('cd;');       // …completed here
      await waitFor(() => messages.some((m) => m === '3.png,4.abcd;'));
      client.close();
      await delay(50);
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('echoes client tunnel-internal ping to the client but never sends it to guacd', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      client.on('message', (data) => messages.push(data.toString()));
      await waitFor(() => messages.length >= 1);

      const active = guacd.conns[guacd.conns.length - 1];
      await active.waitForInstruction('connect');
      const before = active.instructions.length;

      const ping = '0.,4.ping,13.1700000000000;';
      client.send(ping);
      await waitFor(() => messages.some((m) => m === ping), 2_000);
      await delay(80);
      assert.equal(active.instructions.length, before, 'internal ping must not reach guacd');
      client.close();
      await delay(50);
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('drops client-injected handshake opcodes (select/connect/audio) before guacd', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      client.on('message', (data) => messages.push(data.toString()));
      await waitFor(() => messages.length >= 1);

      const active = guacd.conns[guacd.conns.length - 1];
      await active.waitForInstruction('connect');
      const before = active.instructions.length;

      client.send(encodeInstruction('select', 'vnc'));
      client.send(encodeInstruction('connect', 'x'));
      client.send(encodeInstruction('audio'));
      await delay(120);
      assert.equal(active.instructions.length, before, 'handshake opcodes must be blocked');
      assert.equal(active.countInstructions('select'), 1, 'exactly the server-side select remains');
      // size (resize) is allowed through.
      client.send(encodeInstruction('size', '640', '480'));
      await waitFor(() => active.countInstructions('size') === 2, 2_000);
      // A handshake opcode hidden behind an allowed one in the same frame is still dropped.
      client.send(encodeInstruction('size', '800', '600') + encodeInstruction('select', 'vnc'));
      await waitFor(() => active.countInstructions('size') === 3, 2_000);
      await delay(80);
      assert.equal(active.countInstructions('select'), 1, 'select smuggled after size must be blocked');
      client.close();
      await delay(50);
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('forwards a guacd error before ready and closes the client WS', async () => {
    const guacd = await startFakeGuacd(async (conn) => {
      await conn.waitForInstruction('select');
      conn.write(encodeInstruction('error', 'upstream rejected', '707'));
    });
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const messages: string[] = [];
      let closed = false;
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      client.on('message', (data) => messages.push(data.toString()));
      client.on('close', () => { closed = true; });
      await waitFor(() => closed, 3_000);
      assert.deepEqual(messages, [encodeInstruction('error', 'upstream rejected', '707')]);
      assert.equal(s.handle.desktopManager.get(sessionId), null, 'the failed session must be cleaned up');
    } finally {
      await s.close();
      await guacd.close();
    }
  });

  it('closes the client WS (1000) when guacd hangs up', async () => {
    let conn: FakeGuacdConn | null = null;
    const guacd = await startFakeGuacd(async (c) => {
      conn = c;
      await c.waitForInstruction('select');
      c.write(encodeInstruction('args', 'hostname', 'port'));
      await c.waitForInstruction('connect');
      c.write(encodeInstruction('ready', '1'));
    });
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      const messages: string[] = [];
      let closeCode: number | null = null;
      client.on('message', (data) => messages.push(data.toString()));
      client.on('close', (code) => { closeCode = code; });
      await waitFor(() => messages.length >= 1);
      conn!.socket.end(); // guacd hangs up
      await waitFor(() => closeCode !== null, 3_000);
      assert.equal(closeCode, 1000);
    } finally {
      await s.close();
      await guacd.close();
    }
  });
});

describe('desktop WS tickets', () => {
  it('rejects an invalid ticket with HTTP 401', async () => {
    const s = await setup(1);
    try {
      const sessionId = await createSession(s);
      await assert.rejects(
        () => connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, 'bogus-ticket'),
        /401/,
      );
    } finally { await s.close(); }
  });

  it('rejects a reused (single-use) ticket with HTTP 401', async () => {
    const guacd = await startFakeGuacd(standardGuacd());
    const s = await setup(guacd.port);
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      // Retry while the session is still live, so the 401 can only come from reuse.
      assert.ok(s.handle.desktopManager.get(sessionId), 'session must still exist for this check');
      await assert.rejects(
        () => connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket),
        /401/,
        'a consumed ticket must not redeem twice',
      );
      client.close();
      await delay(50);
    } finally { await s.close(); await guacd.close(); }
  });

  it('rejects an SSH session ticket on /ws/desktop with HTTP 401', async () => {
    const s = await setup(1);
    try {
      const sessionId = await createSession(s);
      const sshTicket = s.handle.ticketStore.issue('some-ssh-session', 'writer');
      await assert.rejects(
        () => connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, sshTicket.value),
        /401/,
      );
    } finally { await s.close(); }
  });
});

describe('guacd unavailable', () => {
  it('sends a Guacamole error (512 SERVER_ERROR) without host details or the password, then closes', async () => {
    // Port 1 on loopback: guaranteed refused, no listener.
    const s = await setup(1, { withPassword: true });
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const messages: string[] = [];
      let closed = false;
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      client.on('message', (data) => messages.push(data.toString()));
      client.on('close', () => { closed = true; });
      await waitFor(() => closed, 5_000);
      assert.equal(messages.length, 1);
      const [raw] = messages;
      const parsed = new GuacParser().push(raw);
      assert.equal(parsed[0].opcode, 'error');
      assert.equal(parsed[0].args[1], '512', 'status must be Guacamole SERVER_ERROR');
      assert.ok(!raw.includes(PASSWORD), 'the password must never leak into the error');
      assert.ok(!raw.includes('10.9.9.9'), 'host details must never leak into the error');
      assert.equal(s.handle.desktopManager.get(sessionId), null);
    } finally { await s.close(); }
  });
});

describe('guacd handshake timeout', () => {
  it('closes with UPSTREAM_TIMEOUT (514) when guacd never sends ready', async () => {
    // guacd answers select with args but then stalls forever.
    const guacd = await startFakeGuacd(async (conn) => {
      await conn.waitForInstruction('select');
      conn.write(encodeInstruction('args', 'VERSION_1_5_0', 'hostname', 'port'));
    });
    const s = await setup(guacd.port, { readyTimeoutMs: 200 });
    try {
      const sessionId = await createSession(s);
      const ticket = await issueTicket(s, sessionId);
      const messages: string[] = [];
      let closed = false;
      const client = await connectWs(`ws://127.0.0.1:${s.wsPort}/ws/desktop/${sessionId}`, ticket);
      client.on('message', (data) => messages.push(data.toString()));
      client.on('close', () => { closed = true; });
      await waitFor(() => closed, 3_000);
      const parsed = new GuacParser().push(messages.join(''));
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].opcode, 'error');
      assert.equal(parsed[0].args[1], '514');
      assert.equal(s.handle.desktopManager.get(sessionId), null, 'the stalled session is removed');
    } finally { await s.close(); await guacd.close(); }
  });
});
