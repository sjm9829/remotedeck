// Unit test for the ws slow-consumer guard (no network, fake sockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBackpressureSend, WS_MAX_BUFFERED_BYTES } from '../ws.js';

class FakeSocket {
  readyState = 1; // OPEN
  bufferedAmount = 0;
  sent: string[] = [];
  terminated = 0;
  send(data: string): void { this.sent.push(data); }
  terminate(): void { this.terminated++; }
}

test('sends frames while the outbound buffer is under the limit', () => {
  const ws = new FakeSocket();
  const send = makeBackpressureSend(ws);
  send({ type: 'output' });
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.terminated, 0);
});

test('terminates the socket once bufferedAmount exceeds the limit, and drops the frame', () => {
  const ws = new FakeSocket();
  const send = makeBackpressureSend(ws, 100);
  ws.bufferedAmount = 50;
  send({ type: 'output' });
  assert.equal(ws.sent.length, 1, 'under the limit the frame is enqueued');
  ws.bufferedAmount = 101;
  send({ type: 'output' });
  assert.equal(ws.terminated, 1, 'over the limit the slow consumer is dropped');
  assert.equal(ws.sent.length, 1, 'the dropped frame is not enqueued');
});

test('a closed socket receives nothing (no send, no terminate)', () => {
  const ws = new FakeSocket();
  ws.readyState = 3; // CLOSED
  const send = makeBackpressureSend(ws);
  send({ type: 'output' });
  assert.equal(ws.sent.length, 0);
  assert.equal(ws.terminated, 0);
});

test('a throwing terminate does not propagate', () => {
  const ws = new FakeSocket();
  ws.bufferedAmount = WS_MAX_BUFFERED_BYTES + 1;
  ws.terminate = () => { throw new Error('already gone'); };
  const send = makeBackpressureSend(ws);
  assert.doesNotThrow(() => send({ type: 'output' }));
});
