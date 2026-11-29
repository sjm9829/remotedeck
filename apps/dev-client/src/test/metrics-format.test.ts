import { describe, expect, it } from 'vitest';
import { formatBytes, formatBytesShort, formatRate, formatRateShort, formatUptime, metricsSegments } from '../metrics-format.js';
import type { HostMetrics } from '@remotedeck/types';

const GB = 1024 ** 3;
const metrics: HostMetrics = {
  cpuPercent: 57,
  memTotalBytes: 19.87 * GB,
  memUsedBytes: 7.85 * GB,
  netRxBytesPerSec: 5_000,
  netTxBytesPerSec: 2_500,
  uptimeSeconds: 5 * 86_400 + 3_600,
  disks: [{ mount: '/', percent: 77 }, { mount: '/tmp', percent: 28 }],
  sampledAt: '2026-11-29T00:00:00.000Z',
};

describe('metrics formatting', () => {
  it('formats memory-class bytes, bit rates and coarse uptime', () => {
    expect(formatBytes(7.85 * GB)).toBe('7.85 GB');
    expect(formatBytes(512 * 1024 * 1024)).toBe('512 MB');
    expect(formatRate(5_000)).toBe('40.00 Kb/s');
    expect(formatRate(500_000)).toBe('4.00 Mb/s');
    expect(formatRate(50)).toBe('400 b/s');
    expect(formatUptime(5 * 86_400)).toBe('5일');
    expect(formatUptime(7_200)).toBe('2시간');
    expect(formatUptime(120)).toBe('2분');
  });

  it('offers compact bar variants of the same quantities', () => {
    expect(formatBytesShort(7.85 * GB)).toBe('7.8G');
    expect(formatBytesShort(512 * 1024 * 1024)).toBe('512M');
    expect(formatRateShort(5_000)).toBe('40K');
    expect(formatRateShort(500_000)).toBe('4.0M');
    expect(formatRateShort(50)).toBe('400b');
  });

  it('builds compact status bar segments in display order', () => {
    const segments = metricsSegments(metrics);
    expect(segments.map((s) => s.label)).toEqual(['CPU', '메모리', '네트워크', '디스크', '가동']);
    expect(segments.map((s) => s.short)).toEqual(['CPU', 'MEM', 'NET', 'DSK', 'UP']);
    expect(segments[1].value).toBe('40% 7.8G');
    expect(segments[1].detail).toBe('7.85 GB / 19.87 GB');
    expect(segments[2].value).toBe('↓40K ↑20K');
    expect(segments[2].detail).toBe('↓ 40.00 Kb/s ↑ 20.00 Kb/s');
    expect(segments[3].value).toBe('/ 77% · /tmp 28%');
  });

  it('hides segments whose source is missing', () => {
    const partial: HostMetrics = { ...metrics, cpuPercent: null, memTotalBytes: null, memUsedBytes: null, uptimeSeconds: null, disks: [] };
    expect(metricsSegments(partial).map((s) => s.label)).toEqual(['네트워크']);
  });
});
