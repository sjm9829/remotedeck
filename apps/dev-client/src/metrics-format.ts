// Formatting for the terminal status bar's usage segments (MobaXterm-style
// CPU / memory / network / disk / uptime). Pure and DOM-free so it is
// unit-testable; segments share the shape of the connection segments in
// terminal-status.ts.
//
// Values are compressed for the narrow bar (file pane docked beside the
// terminal): compact units ("7.9G", "148K") with the full-precision text
// kept in `detail` for the tooltip.

import type { HostMetrics } from '@remotedeck/types';
import type { TerminalStatusSegment } from './terminal-status.js';

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** "7.85 GB", "512 MB" — memory-class quantities. */
export function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  return `${Math.round(bytes / KB)} KB`;
}

/** "7.9G", "512M" — compact bar variant of formatBytes. */
export function formatBytesShort(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)}G`;
  if (bytes >= MB) return `${Math.round(bytes / MB)}M`;
  return `${Math.round(bytes / KB)}K`;
}

/** "0.04 Mb/s" — transfer rate in bits (network speeds are conventionally bits). */
export function formatRate(bytesPerSec: number): string {
  const bitsPerSec = bytesPerSec * 8;
  if (bitsPerSec >= 1_000_000) return `${(bitsPerSec / 1_000_000).toFixed(2)} Mb/s`;
  if (bitsPerSec >= 1_000) return `${(bitsPerSec / 1_000).toFixed(2)} Kb/s`;
  return `${Math.round(bitsPerSec)} b/s`;
}

/** "148K", "4.0M" — compact bar variant of formatRate. */
export function formatRateShort(bytesPerSec: number): string {
  const bitsPerSec = bytesPerSec * 8;
  if (bitsPerSec >= 1_000_000) return `${(bitsPerSec / 1_000_000).toFixed(1)}M`;
  if (bitsPerSec >= 1_000) return `${Math.round(bitsPerSec / 1_000)}K`;
  return `${Math.round(bitsPerSec)}b`;
}

/** "5일", "6시간", "12분" — coarse uptime. */
export function formatUptime(seconds: number): string {
  if (seconds >= 86_400) return `${Math.floor(seconds / 86_400)}일`;
  if (seconds >= 3_600) return `${Math.floor(seconds / 3_600)}시간`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}분`;
  return `${Math.floor(seconds)}초`;
}

/** Usage segments appended to the terminal status bar, in display order. */
export function metricsSegments(metrics: HostMetrics): TerminalStatusSegment[] {
  const segments: TerminalStatusSegment[] = [];
  if (metrics.cpuPercent !== null) {
    const cpu = metrics.cpuPercent;
    segments.push({ label: 'CPU', short: 'CPU', value: `${cpu}%`, tone: cpu >= 90 ? 'danger' : cpu >= 75 ? 'warn' : undefined });
  }
  if (metrics.memTotalBytes !== null && metrics.memUsedBytes !== null) {
    const percent = Math.round((metrics.memUsedBytes / metrics.memTotalBytes) * 100);
    const detail = `${formatBytes(metrics.memUsedBytes)} / ${formatBytes(metrics.memTotalBytes)}`;
    segments.push({ label: '메모리', short: 'MEM', value: `${percent}% ${formatBytesShort(metrics.memUsedBytes)}`, detail, tone: percent >= 90 ? 'danger' : percent >= 80 ? 'warn' : undefined });
  }
  if (metrics.netRxBytesPerSec !== null && metrics.netTxBytesPerSec !== null) {
    const detail = `↓ ${formatRate(metrics.netRxBytesPerSec)} ↑ ${formatRate(metrics.netTxBytesPerSec)}`;
    segments.push({ label: '네트워크', short: 'NET', value: `↓${formatRateShort(metrics.netRxBytesPerSec)} ↑${formatRateShort(metrics.netTxBytesPerSec)}`, detail });
  }
  if (metrics.disks.length > 0) {
    // /boot partitions share the root disk and only add noise to the narrow bar:
    // hide them while a real mount is visible, keeping the full list in the tooltip.
    const isBoot = (mount: string) => mount === '/boot' || mount.startsWith('/boot/');
    const shown = metrics.disks.some((disk) => !isBoot(disk.mount)) ? metrics.disks.filter((disk) => !isBoot(disk.mount)) : metrics.disks;
    const value = shown.map((disk) => `${disk.mount} ${disk.percent}%`).join(' · ');
    const detail = metrics.disks.map((disk) => `${disk.mount} ${disk.percent}%`).join(' · ');
    const max = Math.max(...shown.map((disk) => disk.percent));
    segments.push({ label: '디스크', short: 'DSK', value, detail, tone: max >= 90 ? 'danger' : max >= 80 ? 'warn' : undefined });
  }
  if (metrics.uptimeSeconds !== null) segments.push({ label: '가동', short: 'UP', value: formatUptime(metrics.uptimeSeconds) });
  return segments;
}
