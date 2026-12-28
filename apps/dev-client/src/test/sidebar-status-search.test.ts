// Round-2 UI/UX tests: sidebar default-port elision, metrics segment tones +
// boot-mount noise filtering, and the tab bar's always-available quick-connect
// opener. Pure helpers are tested directly; the App assertions use the same
// SSR stubs as app-ui.test.ts.

import { describe, it, expect, vi } from 'vitest';
import { formatHostEndpoint } from '../App.js';
import { metricsSegments } from '../metrics-format.js';
import type { HostMetrics } from '@remotedeck/types';

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    loadAddon() {} open() {} write() {} writeln() {} reset() {} dispose() {} onData() {}
    rows = 24; cols = 80;
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@remotedeck/client-sdk', () => ({
  RemoteDeckClient: class {
    status() { return Promise.resolve({ sessions: { total: 0 } }); }
    listHosts() { return Promise.resolve([]); }
  },
}));

const GB = 1024 ** 3;

function metrics(partial: Partial<HostMetrics> = {}): HostMetrics {
  return {
    cpuPercent: 57,
    memTotalBytes: 19.87 * GB,
    memUsedBytes: 7.85 * GB,
    netRxBytesPerSec: 5_000,
    netTxBytesPerSec: 2_500,
    uptimeSeconds: 5 * 86_400,
    disks: [{ mount: '/', percent: 77 }, { mount: '/tmp', percent: 28 }],
    sampledAt: '2026-12-25T00:00:00.000Z',
    ...partial,
  };
}

const segment = (short: string, partial: Partial<HostMetrics> = {}) => metricsSegments(metrics(partial)).find((s) => s.short === short)!;

describe('formatHostEndpoint — default ports are noise', () => {
  it('omits the protocol default port (ssh 22, rdp 3389, vnc 5900)', () => {
    expect(formatHostEndpoint({ username: 'op', hostname: 'k6.internal', port: 22, protocol: 'ssh' })).toBe('op@k6.internal');
    expect(formatHostEndpoint({ username: 'op', hostname: 'win.lan', port: 3389, protocol: 'rdp' })).toBe('op@win.lan');
    expect(formatHostEndpoint({ username: 'op', hostname: 'mac.lan', port: 5900, protocol: 'vnc' })).toBe('op@mac.lan');
  });

  it('keeps non-default ports visible', () => {
    expect(formatHostEndpoint({ username: 'op', hostname: 'k6.internal', port: 2222, protocol: 'ssh' })).toBe('op@k6.internal:2222');
    expect(formatHostEndpoint({ username: 'op', hostname: 'win.lan', port: 3390, protocol: 'rdp' })).toBe('op@win.lan:3390');
    expect(formatHostEndpoint({ username: 'op', hostname: 'mac.lan', port: 5901, protocol: 'vnc' })).toBe('op@mac.lan:5901');
  });
});

describe('metricsSegments — boot-mount filtering and severity tones', () => {
  it('keeps non-boot mounts in both the summary and the tooltip', () => {
    const dsk = segment('DSK');
    expect(dsk.value).toBe('/ 77% · /tmp 28%');
    expect(dsk.detail).toBe('/ 77% · /tmp 28%');
    expect(dsk.tone).toBeUndefined();
  });

  it('drops /boot mounts from the summary while keeping the full list in the tooltip', () => {
    const dsk = segment('DSK', { disks: [{ mount: '/', percent: 77 }, { mount: '/boot', percent: 11 }, { mount: '/boot/efi', percent: 5 }] });
    expect(dsk.value).toBe('/ 77%');
    expect(dsk.detail).toBe('/ 77% · /boot 11% · /boot/efi 5%');
  });

  it('keeps boot-only hosts readable instead of hiding every mount', () => {
    const dsk = segment('DSK', { disks: [{ mount: '/boot', percent: 11 }] });
    expect(dsk.value).toBe('/boot 11%');
  });

  it('grades CPU severity at 90/75', () => {
    expect(segment('CPU', { cpuPercent: 95 }).tone).toBe('danger');
    expect(segment('CPU', { cpuPercent: 90 }).tone).toBe('danger');
    expect(segment('CPU', { cpuPercent: 80 }).tone).toBe('warn');
    expect(segment('CPU', { cpuPercent: 75 }).tone).toBe('warn');
    expect(segment('CPU', { cpuPercent: 40 }).tone).toBeUndefined();
  });

  it('grades memory severity at 90/80', () => {
    expect(segment('MEM', { memUsedBytes: 19 * GB }).tone).toBe('danger');
    expect(segment('MEM', { memUsedBytes: 18 * GB }).tone).toBe('danger');
    expect(segment('MEM', { memUsedBytes: 16.5 * GB }).tone).toBe('warn');
    expect(segment('MEM', { memUsedBytes: 16 * GB }).tone).toBe('warn');
    expect(segment('MEM').tone).toBeUndefined();
  });

  it('grades the disk summary by its busiest shown mount at 90/80', () => {
    expect(segment('DSK', { disks: [{ mount: '/', percent: 92 }] }).tone).toBe('danger');
    expect(segment('DSK', { disks: [{ mount: '/', percent: 85 }] }).tone).toBe('warn');
    expect(segment('DSK', { disks: [{ mount: '/', percent: 30 }, { mount: '/tmp', percent: 50 }] }).tone).toBeUndefined();
    // A hot /boot still counts: the summary must never hide a red disk.
    expect(segment('DSK', { disks: [{ mount: '/', percent: 30 }, { mount: '/boot', percent: 95 }] }).tone).toBeUndefined();
    expect(segment('DSK', { disks: [{ mount: '/boot', percent: 95 }] }).tone).toBe('danger');
  });
});

describe('App SSR — tab bar (renderToString)', () => {
  it('shows no empty-tab hint and keeps the always-available quick-connect opener', async () => {
    const React = await import('react');
    const { renderToString } = await import('react-dom/server');
    const { App } = await import('../App.js');
    const html = renderToString(React.createElement(App)).replace(/<!-- -->/g, '');
    expect(html).not.toContain('호스트를 누르면');
    expect(html).not.toContain('rd-tabs-hint');
    expect(html).toContain('class="ui-btn ui-btn--ghost ui-btn--sm rd-tabs-quick"');
    expect(html).toContain('aria-label="빠른 연결"');
    expect(html).toContain('rd-quick-kbd');
  });
});
