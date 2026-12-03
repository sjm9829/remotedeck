// client-sdk desktop session methods: REST contracts, desktop WS URL derivation
// (direct + same-origin) and the ticket subprotocol. Follows the patterns of
// index.test.ts (fetch stub + FakeWebSocket).

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { RemoteDeckClient, buildDesktopWsUrl, WS_SUBPROTOCOL_PREFIX } from '../index.js';

let fetchCalls: Array<{ url: string; options: any }> = [];
let origFetch: any;

function stubFetch(responseBody: object): void {
  origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any): Promise<any> => {
    const url: string = typeof input === 'string' ? input : input.url ?? String(input);
    fetchCalls.push({ url, options: init ?? {} });
    return new Response(JSON.stringify(responseBody), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as any;
}

function restoreFetch(): void { globalThis.fetch = origFetch; }

const DESKTOP_DTO = {
  id: 'ds-1', hostId: 'h1', protocol: 'rdp', width: 1920, height: 1080, dpi: 96,
  createdAt: '2026-01-01T00:00:00.000Z', state: 'pending',
};

describe('desktop REST methods', () => {
  beforeEach(() => { fetchCalls = []; stubFetch({ data: DESKTOP_DTO }); });
  afterEach(() => { restoreFetch(); });

  it('createDesktopSession posts to /api/desktop/sessions with the size payload', async () => {
    const c = new RemoteDeckClient({ baseUrl: 'http://localhost:4100', token: 't'.repeat(40) });
    const session = await c.createDesktopSession({ hostId: 'h1', width: 1920, height: 1080, dpi: 120 });
    assert.equal(session.id, 'ds-1');
    assert.equal(session.state, 'pending');
    assert.equal(fetchCalls[0].url, 'http://localhost:4100/api/desktop/sessions');
    assert.equal(fetchCalls[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(fetchCalls[0].options.body), { hostId: 'h1', width: 1920, height: 1080, dpi: 120 });
  });

  it('listDesktopSessions returns the data array', async () => {
    restoreFetch();
    stubFetch({ data: [DESKTOP_DTO] });
    const c = new RemoteDeckClient({ baseUrl: '', mode: 'same-origin' });
    const list = await c.listDesktopSessions();
    assert.equal(list[0].hostId, 'h1');
    assert.equal(fetchCalls[0].url, '/api/desktop/sessions');
  });

  it('desktopWsTicket posts to the session ws-ticket path', async () => {
    stubFetch({ data: { ticket: 'tk-1', sessionId: 'ds-1', role: 'writer', expiresAt: 'x' } });
    const c = new RemoteDeckClient({ baseUrl: '', mode: 'same-origin' });
    const t = await c.desktopWsTicket('ds-1');
    assert.equal(t.ticket, 'tk-1');
    assert.equal(fetchCalls[0].url, '/api/desktop/sessions/ds-1/ws-ticket');
    assert.deepEqual(JSON.parse(fetchCalls[0].options.body), { role: 'writer' });
  });

  it('closeDesktopSession sends DELETE without a body', async () => {
    stubFetch({});
    const c = new RemoteDeckClient({ baseUrl: 'http://localhost:4100', token: 't'.repeat(40) });
    await c.closeDesktopSession('ds-1');
    assert.equal(fetchCalls[0].url, 'http://localhost:4100/api/desktop/sessions/ds-1');
    assert.equal(fetchCalls[0].options.method, 'DELETE');
    assert.equal(fetchCalls[0].options.body, undefined);
  });
});

describe('desktopWsUrl / buildDesktopWsUrl', () => {
  it('direct mode derives ws://…/ws/desktop/<id> from the baseUrl', () => {
    assert.equal(buildDesktopWsUrl({ baseUrl: 'http://localhost:4100', mode: 'direct' }, 'ds-1'), 'ws://localhost:4100/ws/desktop/ds-1');
  });

  it('direct https derives wss://', () => {
    assert.equal(buildDesktopWsUrl({ baseUrl: 'https://remote.example', mode: 'direct' }, 'ds-2'), 'wss://remote.example/ws/desktop/ds-2');
  });

  it('same-origin mode uses pageOrigin plus the path prefix', () => {
    assert.equal(
      buildDesktopWsUrl({ baseUrl: '/remotedeck', mode: 'same-origin', pageOrigin: 'https://workbench.example' }, 'ds-3'),
      'wss://workbench.example/remotedeck/ws/desktop/ds-3',
    );
  });

  it('client.desktopWsUrl mirrors buildDesktopWsUrl in both modes', () => {
    const direct = new RemoteDeckClient({ baseUrl: 'http://localhost:4100', token: 'x' });
    assert.equal(direct.desktopWsUrl('ds-4'), 'ws://localhost:4100/ws/desktop/ds-4');
    const sameOrigin = new RemoteDeckClient({ baseUrl: '/rd', mode: 'same-origin', pageOrigin: 'http://localhost:3000' });
    assert.equal(sameOrigin.desktopWsUrl('ds-5'), 'ws://localhost:3000/rd/ws/desktop/ds-5');
  });
});

// FakeWebSocket captures the URL and protocols without a real network connection.
class FakeWebSocket {
  static lastUrl = '';
  static lastProtocols: string[] = [];
  constructor(url: string, protocols?: string | string[]) {
    FakeWebSocket.lastUrl = url;
    FakeWebSocket.lastProtocols = typeof protocols === 'string' ? [protocols] : (protocols ?? []);
  }
  onopen?: (() => void) | null = null;
  onclose?: (() => void) | null = null;
  onmessage?: ((ev: any) => void) | null = null;
  send() {}
  close() {}
}

describe('connectDesktop - WebSocket URL and subprotocol', () => {
  let origWS: any;
  beforeEach(() => {
    origWS = (globalThis as any).WebSocket;
    (globalThis as any).WebSocket = FakeWebSocket;
  });
  afterEach(() => { (globalThis as any).WebSocket = origWS; });

  it('uses the desktop path and the remotedeck.v1.<ticket> subprotocol', () => {
    const c = new RemoteDeckClient({ baseUrl: 'http://localhost:4100', token: 'x'.repeat(32) });
    c.connectDesktop('ds-9', 'abc123');
    assert.equal(FakeWebSocket.lastUrl, 'ws://localhost:4100/ws/desktop/ds-9');
    assert.deepEqual(FakeWebSocket.lastProtocols, [WS_SUBPROTOCOL_PREFIX + 'abc123']);
  });

  it('same-origin mode keeps the proxy prefix and wss scheme', () => {
    const c = new RemoteDeckClient({ baseUrl: '/remotedeck', mode: 'same-origin', pageOrigin: 'https://workbench.example' });
    c.connectDesktop('ds-10', 'def456');
    assert.equal(FakeWebSocket.lastUrl, 'wss://workbench.example/remotedeck/ws/desktop/ds-10');
  });
});
