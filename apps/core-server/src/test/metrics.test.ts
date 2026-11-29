// Unit tests for session metrics: the METRICS_COMMAND output parser and the
// TTL-cached poller (cache, dedupe, null on unavailable shells).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { METRICS_COMMAND, createSessionMetrics, parseMetricsOutput } from '../metrics.js';
import type { ShellHandle } from '@remotedeck/core/session/transport';

const SAMPLE = [
  'cpu 100 200|200 300',
  'net 1000 500|2000 1500',
  'mem 20860264 4267120',
  'uptime 432000.25',
  'disk /=77 /tmp=28 /boot=17 ',
  '',
].join('\n');

describe('parseMetricsOutput', () => {
  it('parses cpu, memory, network, uptime and disks from one sample', () => {
    const m = parseMetricsOutput(SAMPLE);
    assert.ok(m);
    // busy delta 100, idle delta 100 -> 50%
    assert.equal(m.cpuPercent, 50);
    assert.equal(m.memTotalBytes, 20860264 * 1024);
    assert.equal(m.memUsedBytes, (20860264 - 4267120) * 1024);
    assert.equal(m.netRxBytesPerSec, 1000);
    assert.equal(m.netTxBytesPerSec, 1000);
    assert.equal(m.uptimeSeconds, 432000);
    assert.deepEqual(m.disks, [{ mount: '/', percent: 77 }, { mount: '/tmp', percent: 28 }, { mount: '/boot', percent: 17 }]);
  });

  it('returns null when a required source is missing (non-Linux host)', () => {
    assert.equal(parseMetricsOutput('cpu 1 2|1 2\n'), null);
    assert.equal(parseMetricsOutput('mem 1 2\n'), null);
    assert.equal(parseMetricsOutput(''), null);
    assert.equal(parseMetricsOutput('garbage output\nno data\n'), null);
  });

  it('keeps cpuPercent inside 0-100 and drops negative network deltas', () => {
    const m = parseMetricsOutput('cpu 0 0|0 100\nnet 500 500|100 100\nmem 100 50\nuptime 1\n');
    assert.ok(m);
    assert.equal(m.cpuPercent, 0); // zero busy delta with idle delta -> 0%
    assert.equal(m.netRxBytesPerSec, null);
    assert.equal(m.netTxBytesPerSec, null);
  });
});

describe('createSessionMetrics', () => {
  function shellWith(exec?: (command: string) => Promise<string>): ShellHandle {
    const handle = new EventEmitter() as ShellHandle;
    Object.assign(handle, { write() {}, resize() {}, close() {}, closed: false });
    if (exec) handle.exec = exec;
    return handle;
  }

  it('runs the metrics command through the shell exec channel and parses it', async () => {
    let sent: string | null = null;
    const getMetrics = createSessionMetrics(() => shellWith(async (command) => { sent = command; return SAMPLE; }));
    const m = await getMetrics('s1');
    assert.equal(sent, METRICS_COMMAND);
    assert.equal(m?.cpuPercent, 50);
  });

  it('serves repeated polls from the TTL cache without re-exec', async () => {
    let calls = 0;
    const getMetrics = createSessionMetrics(() => shellWith(async () => { calls += 1; return SAMPLE; }), { ttlMs: 60_000 });
    await getMetrics('s1');
    await getMetrics('s1');
    await getMetrics('s1');
    assert.equal(calls, 1);
  });

  it('resolves null when the shell has no exec channel or the command fails', async () => {
    const noExec = createSessionMetrics(() => shellWith());
    assert.equal(await noExec('s1'), null);
    const failing = createSessionMetrics(() => shellWith(async () => { throw new Error('closed'); }));
    assert.equal(await failing('s2'), null);
    const noShell = createSessionMetrics(() => null);
    assert.equal(await noShell('s3'), null);
  });

  it('deduplicates concurrent polls for the same session', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const getMetrics = createSessionMetrics(() => shellWith(async () => { calls += 1; await gate; return SAMPLE; }));
    const a = getMetrics('s1'); const b = getMetrics('s1');
    release();
    await Promise.all([a, b]);
    assert.equal(calls, 1);
  });
});
