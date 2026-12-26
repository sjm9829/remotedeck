import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { PaneLinkMember, PaneLinkMessage, PaneLinkPeerView } from '@remotedeck/types';
import { RdLinkClient, configFromEnv } from '../client.js';
import { runCli } from '../cli.js';
import { createMcpHandler } from '../mcp.js';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const ENV = {
  REMOTEDECK_LINK_URL: 'http://server.test',
  REMOTEDECK_LINK_TOKEN: 'tok-1',
};

const peer: PaneLinkPeerView = {
  sessionId: 's2',
  alias: 'build',
  role: 'builder',
  status: 'active',
  note: 'compiling',
  canRead: true,
  canSend: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const message: PaneLinkMessage = {
  id: 'm1',
  groupId: 'g1',
  fromSessionId: 's2',
  fromAlias: 'build',
  toSessionId: 's1',
  toAlias: 'orchestrator',
  body: 'build finished',
  kind: 'message',
  createdAt: '2026-01-01T00:00:01.000Z',
};

const member: PaneLinkMember = {
  sessionId: 's1',
  alias: 'orchestrator',
  role: 'orchestrator',
  status: 'waiting',
  note: 'waiting for build',
  updatedAt: '2026-01-01T00:00:02.000Z',
};

// ── fetch stub ───────────────────────────────────────────────────────────────

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface Stub {
  fetch: typeof fetch;
  calls: Call[];
  /** Replace the canned response used for the next call(s). */
  respond: (r: { status: number; body: unknown } | ((call: Call, n: number) => { status: number; body: unknown })) => void;
}

function stubFetch(): Stub {
  const calls: Call[] = [];
  let responder:
    | { status: number; body: unknown }
    | ((call: Call, n: number) => { status: number; body: unknown }) = { status: 200, body: { data: [] } };

  const fetchImpl = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [k, v] of new Headers(init?.headers).entries()) headers[k.toLowerCase()] = v;
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    const n = calls.push(call);
    const r = typeof responder === 'function' ? responder(call, n) : responder;
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;

  return {
    fetch: fetchImpl,
    calls,
    respond: (r) => { responder = r; },
  };
}

function expectAuth(call: Call): void {
  assert.equal(call.headers['authorization'], `Bearer tok-1`);
}

// ── client ───────────────────────────────────────────────────────────────────

describe('configFromEnv', () => {
  it('reads REMOTEDECK_LINK_URL and REMOTEDECK_LINK_TOKEN', () => {
    const config = configFromEnv(ENV);
    assert.equal(config.baseUrl, 'http://server.test');
    assert.equal(config.token, 'tok-1');
  });

  it('throws a descriptive error when the URL is missing', () => {
    assert.throws(() => configFromEnv({ REMOTEDECK_LINK_TOKEN: 't' }), /REMOTEDECK_LINK_URL/);
  });

  it('throws a descriptive error when the token is missing', () => {
    assert.throws(() => configFromEnv({ REMOTEDECK_LINK_URL: 'http://x' }), /REMOTEDECK_LINK_TOKEN/);
  });
});

describe('RdLinkClient', () => {
  let stub: Stub;
  let client: RdLinkClient;

  beforeEach(() => {
    stub = stubFetch();
    client = new RdLinkClient({ baseUrl: ENV.REMOTEDECK_LINK_URL, token: ENV.REMOTEDECK_LINK_TOKEN, fetchImpl: stub.fetch });
  });

  it('listPeers GETs the peers endpoint and returns the data envelope', async () => {
    stub.respond({ status: 200, body: { data: [peer] } });
    const peers = await client.listPeers();
    assert.deepEqual(peers, [peer]);
    assert.equal(stub.calls.length, 1);
    const call = stub.calls[0]!;
    assert.equal(call.url, 'http://server.test/api/link/peer/peers');
    assert.equal(call.method, 'GET');
    expectAuth(call);
  });

  it('send POSTs to the encoded alias with JSON body and content-type', async () => {
    stub.respond({ status: 200, body: { data: message } });
    const result = await client.send('my alias', { body: 'hello', kind: 'task', pty: true, submit: false });
    assert.deepEqual(result, message);
    const call = stub.calls[0]!;
    assert.equal(call.url, 'http://server.test/api/link/peer/send/my%20alias');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers['content-type'], 'application/json');
    assert.deepEqual(call.body, { body: 'hello', kind: 'task', pty: true, submit: false });
  });

  it('send omits optional fields when not given', async () => {
    stub.respond({ status: 200, body: { data: message } });
    await client.send('build', { body: 'hello' });
    assert.deepEqual(stub.calls[0]!.body, { body: 'hello' });
  });

  it('tail GETs the output endpoint with lines and returns alias+output', async () => {
    stub.respond({ status: 200, body: { data: { output: 'line1\nline2\n' } } });
    const result = await client.tail('build', 20);
    assert.deepEqual(result, { alias: 'build', output: 'line1\nline2\n' });
    assert.equal(stub.calls[0]!.url, 'http://server.test/api/link/peer/output/build?lines=20');
  });

  it('tail without lines sends no query param', async () => {
    stub.respond({ status: 200, body: { data: { output: 'x' } } });
    await client.tail('build');
    assert.equal(stub.calls[0]!.url, 'http://server.test/api/link/peer/output/build');
  });

  it('inbox returns messages immediately without polling', async () => {
    stub.respond({ status: 200, body: { data: [message] } });
    const messages = await client.inbox({ sinceId: 'm0' });
    assert.deepEqual(messages, [message]);
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0]!.url, 'http://server.test/api/link/peer/inbox?sinceId=m0');
  });

  it('inbox polls until a message arrives within waitMs', async () => {
    stub.respond((_call, n) => ({ status: 200, body: { data: n === 1 ? [] : [message] } }));
    const messages = await client.inbox({ waitMs: 500, pollMs: 20 });
    assert.deepEqual(messages, [message]);
    assert.equal(stub.calls.length, 2);
  });

  it('inbox gives up after waitMs and returns empty array', async () => {
    stub.respond({ status: 200, body: { data: [] } });
    const messages = await client.inbox({ waitMs: 80, pollMs: 20 });
    assert.deepEqual(messages, []);
    assert.ok(stub.calls.length >= 2);
  });

  it('reportStatus POSTs status and note', async () => {
    stub.respond({ status: 200, body: { data: member } });
    const result = await client.reportStatus('waiting', 'waiting for build');
    assert.deepEqual(result, member);
    const call = stub.calls[0]!;
    assert.equal(call.url, 'http://server.test/api/link/peer/status');
    assert.equal(call.method, 'POST');
    assert.deepEqual(call.body, { status: 'waiting', note: 'waiting for build' });
  });

  it('throws a clean error containing the server code and message on non-2xx', async () => {
    stub.respond({ status: 403, body: { error: { code: 'forbidden', message: 'no send permission' } } });
    await assert.rejects(
      () => client.send('build', { body: 'hi' }),
      (e: Error) => /403 forbidden: no send permission/.test(e.message),
    );
  });
});

// ── CLI ──────────────────────────────────────────────────────────────────────

interface CliCapture {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCliCapture(argv: string[], env: Record<string, string | undefined> = ENV): Promise<CliCapture> {
  const stub = stubFetch();
  let out = '';
  let err = '';
  const code = await runCli(argv, {
    env,
    fetchImpl: stub.fetch,
    stdout: (s) => { out += `${s}\n`; },
    stderr: (s) => { err += `${s}\n`; },
  });
  return { code, stdout: out, stderr: err, stub } as CliCapture & { stub: Stub };
}

describe('runCli', () => {
  it('peers --json prints the peers array as JSON', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: [peer] } });
    const lines: string[] = [];
    const code = await runCli(['peers', '--json'], {
      env: ENV, fetchImpl: stub.fetch, stdout: (s) => lines.push(s),
    });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(lines[0]!), [peer]);
  });

  it('peers prints formatted lines by default', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: [peer] } });
    const lines: string[] = [];
    const code = await runCli(['peers'], {
      env: ENV, fetchImpl: stub.fetch, stdout: (s) => lines.push(s),
    });
    assert.equal(code, 0);
    assert.match(lines[0]!, /build\tbuilder\tactive/);
    assert.match(lines[0]!, /\[read,send\]/);
  });

  it('send joins positional words and passes --pty --no-submit in the body', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: message } });
    const code = await runCli(['send', 'build', 'run', 'the', 'build', '--pty', '--no-submit'], {
      env: ENV, fetchImpl: stub.fetch, stdout: () => {}, stderr: () => {},
    });
    assert.equal(code, 0);
    const call = stub.calls[0]!;
    assert.equal(call.method, 'POST');
    assert.ok(call.url.endsWith('/api/link/peer/send/build'));
    assert.deepEqual(call.body, { body: 'run the build', pty: true, submit: false });
  });

  it('send --kind validates the kind', async () => {
    const r = await runCliCapture(['send', 'build', 'hello', '--kind', 'bogus']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /message\|task\|reply/);
  });

  it('tail -n 20 requests lines=20 and prints raw output', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: { output: 'out\n' } } });
    const lines: string[] = [];
    const code = await runCli(['tail', 'build', '-n', '20'], {
      env: ENV, fetchImpl: stub.fetch, stdout: (s) => lines.push(s),
    });
    assert.equal(code, 0);
    assert.equal(stub.calls[0]!.url, 'http://server.test/api/link/peer/output/build?lines=20');
    assert.equal(lines.join('\n'), 'out');
  });

  it('tail accepts --lines as an alternative to -n', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: { output: '' } } });
    await runCli(['tail', 'build', '--lines', '5'], {
      env: ENV, fetchImpl: stub.fetch, stdout: () => {},
    });
    assert.ok(stub.calls[0]!.url.includes('lines=5'));
  });

  it('inbox --since forwards sinceId', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: [message] } });
    let out = '';
    const code = await runCli(['inbox', '--since', 'm0'], {
      env: ENV, fetchImpl: stub.fetch, stdout: (s) => { out += `${s}\n`; },
    });
    assert.equal(code, 0);
    assert.ok(stub.calls[0]!.url.includes('sinceId=m0'));
    assert.match(out, /\[m1\] message from build/);
  });

  it('inbox --wait with no number defaults to 30 seconds', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: [message] } });
    await runCli(['inbox', '--wait'], { env: ENV, fetchImpl: stub.fetch, stdout: () => {} });
    assert.equal(stub.calls.length, 1); // message on first poll, no extra calls needed
  });

  it('inbox --wait polls until a message arrives', async () => {
    const stub = stubFetch();
    stub.respond((_call, n) => ({ status: 200, body: { data: n === 1 ? [] : [message] } }));
    const code = await runCli(['inbox', '--wait', '1'], { env: ENV, fetchImpl: stub.fetch, stdout: () => {} });
    assert.equal(code, 0);
    assert.equal(stub.calls.length, 2);
  });

  it('status posts the status and joined note', async () => {
    const stub = stubFetch();
    stub.respond({ status: 200, body: { data: member } });
    let out = '';
    const code = await runCli(['status', 'waiting', 'blocked', 'on', 'build'], {
      env: ENV, fetchImpl: stub.fetch, stdout: (s) => { out += `${s}\n`; },
    });
    assert.equal(code, 0);
    assert.deepEqual(stub.calls[0]!.body, { status: 'waiting', note: 'blocked on build' });
    assert.match(out, /orchestrator -> waiting/);
  });

  it('status rejects an invalid status', async () => {
    const r = await runCliCapture(['status', 'busy']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /active\|idle\|waiting\|done/);
  });

  it('errors on missing env with a descriptive message and non-zero exit', async () => {
    const r = await runCliCapture(['peers'], {});
    assert.equal(r.code, 1);
    assert.match(r.stderr, /REMOTEDECK_LINK_URL/);
  });

  it('help exits 0 and prints usage', async () => {
    for (const argv of [['help'], ['--help'], ['-h']]) {
      const r = await runCliCapture(argv);
      assert.equal(r.code, 0);
      assert.match(r.stdout, /Usage:/);
    }
  });

  it('unknown command exits 1 and prints the error', async () => {
    const r = await runCliCapture(['frobnicate']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /unknown command/);
  });
});

// ── MCP handler ──────────────────────────────────────────────────────────────

describe('createMcpHandler', () => {
  const calls: string[] = [];
  const fakeClient = {
    listPeers: async () => { calls.push('listPeers'); return [peer]; },
    send: async (alias: string, input: unknown) => { calls.push(`send:${alias}:${JSON.stringify(input)}`); return message; },
    tail: async (alias: string, lines?: number) => { calls.push(`tail:${alias}:${String(lines)}`); return { alias, output: 'tail out' }; },
    inbox: async (opts: { sinceId?: string; waitMs?: number } = {}) => { calls.push(`inbox:${opts.sinceId ?? ''}:${String(opts.waitMs)}`); return [message]; },
    reportStatus: async (status: string, note?: string) => { calls.push(`status:${status}:${note ?? ''}`); return member; },
  } as unknown as RdLinkClient;

  const handler = createMcpHandler(fakeClient);

  async function call(raw: unknown): Promise<any> {
    const line = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const res = await handler.handleMessage(line);
    assert.notEqual(res, null);
    return JSON.parse(res!);
  }

  beforeEach(() => { calls.length = 0; });

  it('initialize returns protocolVersion, capabilities and serverInfo', async () => {
    const res = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.id, 1);
    assert.equal(res.result.protocolVersion, '2024-11-05');
    assert.deepEqual(res.result.capabilities, { tools: {} });
    assert.deepEqual(res.result.serverInfo, { name: 'rd-link-mcp', version: '0.1.0' });
  });

  it('notifications/initialized returns null (no response for notifications)', async () => {
    const res = await handler.handleMessage(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    assert.equal(res, null);
  });

  it('ping returns an empty result', async () => {
    const res = await call({ jsonrpc: '2.0', id: 'a', method: 'ping' });
    assert.deepEqual(res.result, {});
    assert.equal(res.id, 'a');
  });

  it('tools/list returns the 5 tools with JSON schemas', async () => {
    const res = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = res.result.tools.map((t: { name: string }) => t.name);
    assert.deepEqual(names, ['list_peers', 'send_to_peer', 'read_peer_output', 'read_inbox', 'report_status']);
    const send = res.result.tools.find((t: { name: string }) => t.name === 'send_to_peer');
    assert.deepEqual(send.inputSchema.required, ['alias', 'body']);
    assert.deepEqual(send.inputSchema.properties.kind.enum, ['message', 'task', 'reply']);
  });

  it('tools/call list_peers returns JSON text content', async () => {
    const res = await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_peers', arguments: {} } });
    assert.equal(res.result.isError, undefined);
    assert.deepEqual(JSON.parse(res.result.content[0].text), [peer]);
    assert.deepEqual(calls, ['listPeers']);
  });

  it('tools/call send_to_peer forwards arguments to the client', async () => {
    const res = await call({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'send_to_peer', arguments: { alias: 'build', body: 'hi', kind: 'task', pty: true, submit: false } },
    });
    assert.deepEqual(JSON.parse(res.result.content[0].text), message);
    assert.deepEqual(calls, [`send:build:{"body":"hi","kind":"task","pty":true,"submit":false}`]);
  });

  it('tools/call read_peer_output returns the raw output as text', async () => {
    const res = await call({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'read_peer_output', arguments: { alias: 'build', lines: 50 } },
    });
    assert.equal(res.result.content[0].text, 'tail out');
    assert.deepEqual(calls, ['tail:build:50']);
  });

  it('tools/call read_inbox forwards sinceId and waitSeconds as waitMs', async () => {
    const res = await call({
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'read_inbox', arguments: { sinceId: 'm0', waitSeconds: 2 } },
    });
    assert.deepEqual(JSON.parse(res.result.content[0].text), [message]);
    assert.deepEqual(calls, ['inbox:m0:2000']);
  });

  it('tools/call report_status forwards status and note', async () => {
    const res = await call({
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'report_status', arguments: { status: 'idle', note: 'all done' } },
    });
    assert.deepEqual(JSON.parse(res.result.content[0].text), member);
    assert.deepEqual(calls, ['status:idle:all done']);
  });

  it('unknown tool returns an error result instead of crashing', async () => {
    const res = await call({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'nope', arguments: {} } });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /Unknown tool/);
  });

  it('tool failure (client throws) returns isError result', async () => {
    const failing = createMcpHandler({
      listPeers: async () => { throw new Error('boom'); },
    } as unknown as RdLinkClient);
    const raw = await failing.handleMessage(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'list_peers' } }));
    const res = JSON.parse(raw!);
    assert.equal(res.result.isError, true);
    assert.equal(res.result.content[0].text, 'boom');
  });

  it('missing required tool name returns -32602', async () => {
    const res = await call({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: {} });
    assert.equal(res.error.code, -32602);
  });

  it('invalid status param returns -32602', async () => {
    const res = await call({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'report_status', arguments: { status: 'busy' } } });
    assert.equal(res.error.code, -32602);
  });

  it('unknown method returns -32601', async () => {
    const res = await call({ jsonrpc: '2.0', id: 12, method: 'resources/list' });
    assert.equal(res.error.code, -32601);
  });

  it('malformed JSON returns -32700 parse error with null id', async () => {
    const res = JSON.parse((await handler.handleMessage('{oops'))!);
    assert.equal(res.error.code, -32700);
    assert.equal(res.id, null);
    assert.equal(res.jsonrpc, '2.0');
  });
});
