// Unit tests for the download integrity wrapper (no network): short-read
// detection, mid-stream error propagation, passthrough, and consumer-abort
// cleanup of the underlying read stream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { integrityCheckedDownload } from '../transport-sftp.js';

async function collect(stream: Readable): Promise<{ parts: Buffer[]; error: Error | null }> {
  const parts: Buffer[] = [];
  let error: Error | null = null;
  try {
    for await (const c of stream) parts.push(c as Buffer);
  } catch (e) {
    error = e as Error;
  }
  return { parts, error };
}

test('passes content through and succeeds when the byte count matches', async () => {
  const data = Buffer.from('hello world');
  const out = integrityCheckedDownload(Readable.from(data), data.length);
  const { parts, error } = await collect(out);
  assert.equal(error, null);
  assert.equal(Buffer.concat(parts).toString(), 'hello world');
});

test('succeeds when no expected size is known (null)', async () => {
  const out = integrityCheckedDownload(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), null);
  const { parts, error } = await collect(out);
  assert.equal(error, null);
  assert.equal(Buffer.concat(parts).toString(), 'abcd');
});

test('a short read (clean EOF before expected size) fails with download_truncated', async () => {
  const out = integrityCheckedDownload(Readable.from(Buffer.from('short')), 100);
  const { error } = await collect(out);
  assert.ok(error, 'the truncated download must reject');
  assert.equal((error as any).code, 'download_truncated');
  // Note: unconsumed buffered bytes are discarded by destroy() — the guarantee is
  // that the download FAILS (the consumer learns of the truncation), not that the
  // partial bytes are all delivered before the failure.
});

test('a mid-stream source error propagates to the consumer', async () => {
  const boom = Object.assign(new Error('no response from server'), { code: 'sftp_failure' });
  const src = new Readable({
    read() {
      this.push(Buffer.from('partial'));
      process.nextTick(() => this.destroy(boom));
    },
  });
  const out = integrityCheckedDownload(src, 1000);
  const { error } = await collect(out);
  assert.equal(error, boom);
});

test('a late source error after a successful download is a no-op (no uncaught error)', async () => {
  const data = Buffer.from('done');
  const src = Readable.from(data);
  const out = integrityCheckedDownload(src, data.length);
  const { parts, error } = await collect(out);
  assert.equal(error, null);
  assert.equal(Buffer.concat(parts).toString(), 'done');
  // Connection-level errors can arrive after the consumer is done (teardown);
  // the wrapper's source error listener must absorb them, not crash the process.
  process.nextTick(() => src.emit('error', new Error('late teardown error')));
  await new Promise((res) => setTimeout(res, 20));
});

test('consumer abort (destroy) stops the underlying read stream', async () => {
  let destroyed = false;
  const src = new Readable({
    read() { this.push(Buffer.alloc(1024, 1)); },
    destroy(_err, cb) { destroyed = true; cb(null); },
  });
  const out = integrityCheckedDownload(src, null);
  await new Promise((res) => setImmediate(res)); // let the pipe deliver the first chunk
  const first = out.read();
  assert.ok(first, 'data should flow');
  out.destroy();
  await new Promise((res) => setTimeout(res, 20));
  assert.ok(destroyed, 'aborting the download must destroy the source read stream');
});
