// Session metrics: server resource usage (CPU, memory, network, disks, uptime)
// collected by running a one-shot read-only command over the session's OWN SSH
// connection (a separate exec channel, never the interactive PTY). The command
// samples /proc/stat and /proc/net/dev twice 1s apart so one round trip yields
// utilization and transfer rates. Results are cached for a short TTL and
// per-session polls are deduplicated so several UI tabs never burst one host.
// Anything the remote side does not expose (non-Linux, restricted shell) yields
// null and the UI simply hides the metric segments.

import type { HostDiskUsage, HostMetrics } from '@remotedeck/types';
import type { ShellHandle } from '@remotedeck/core/session/transport';

export const METRICS_COMMAND = [
  `c1=$(awk '/^cpu /{print $2+$3+$4+$6+$7+$8, $5+$6}' /proc/stat)`,
  `n1=$(awk 'NR>2{gsub(":","");if($1!="lo"){rx+=$2;tx+=$10}}END{print rx+0,tx+0}' /proc/net/dev)`,
  `sleep 1`,
  `c2=$(awk '/^cpu /{print $2+$3+$4+$6+$7+$8, $5+$6}' /proc/stat)`,
  `n2=$(awk 'NR>2{gsub(":","");if($1!="lo"){rx+=$2;tx+=$10}}END{print rx+0,tx+0}' /proc/net/dev)`,
  `m=$(awk '/^MemTotal:/{t=$2}/^MemAvailable:/{a=$2}END{print t+0,a+0}' /proc/meminfo)`,
  `u=$(cut -d' ' -f1 /proc/uptime)`,
  `d=$(df -P | awk 'NR>1 && $1 ~ /^\\// {sub(/%/,"",$5); printf "%s=%s ", $6, $5}')`,
  `printf 'cpu %s\\nnet %s\\nmem %s\\nuptime %s\\ndisk %s\\n' "$c1|$c2" "$n1|$n2" "$m" "$u" "$d"`,
].join('; ') + ';';

const KB = 1024;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

/** Parse the METRICS_COMMAND output; null when a required source is missing. */
export function parseMetricsOutput(text: string): HostMetrics | null {
  const lineFor = (prefix: string): string | null => {
    for (const line of text.split('\n')) {
      if (line.startsWith(prefix + ' ')) return line.slice(prefix.length + 1).trim();
    }
    return null;
  };
  const cpuRaw = lineFor('cpu');
  const netRaw = lineFor('net');
  const memRaw = lineFor('mem');
  const uptimeRaw = lineFor('uptime');
  const diskRaw = lineFor('disk');
  if (!cpuRaw || !netRaw || !memRaw) return null;

  const numbers = (value: string | null): number[] => (value ?? '').split(/\s+/).map(Number).filter((n) => Number.isFinite(n));
  // cpu: "<busy1> <idle1>|<busy2> <idle2>" — busy excludes idle+iowait, idle includes both.
  const [c1, c2] = cpuRaw.split('|');
  const [busy1, idle1] = numbers(c1);
  const [busy2, idle2] = numbers(c2);
  const busyDelta = busy2 - busy1;
  const idleDelta = idle2 - idle1;
  const cpuPercent = busyDelta + idleDelta > 0 ? Math.round(clampPercent((busyDelta / (busyDelta + idleDelta)) * 100)) : null;

  // net: "<rx1> <tx1>|<rx2> <tx2>" sampled 1s apart (the command sleeps 1).
  const [n1, n2] = netRaw.split('|');
  const [rx1, tx1] = numbers(n1);
  const [rx2, tx2] = numbers(n2);
  const netRxBytesPerSec = rx2 - rx1 >= 0 ? rx2 - rx1 : null;
  const netTxBytesPerSec = tx2 - tx1 >= 0 ? tx2 - tx1 : null;

  // mem: "<total_kb> <avail_kb>"
  const [totalKb, availKb] = numbers(memRaw);
  const memTotalBytes = totalKb > 0 ? totalKb * KB : null;
  const memUsedBytes = memTotalBytes !== null && availKb >= 0 ? Math.min(memTotalBytes, (totalKb - availKb) * KB) : null;

  const uptimeSeconds = uptimeRaw ? Math.max(0, Math.round(Number(uptimeRaw))) || null : null;

  const disks: HostDiskUsage[] = [];
  for (const token of (diskRaw ?? '').split(/\s+/).filter(Boolean)) {
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    const percent = Number(token.slice(eq + 1));
    if (Number.isFinite(percent)) disks.push({ mount: token.slice(0, eq), percent });
  }

  return { cpuPercent, memTotalBytes, memUsedBytes, netRxBytesPerSec, netTxBytesPerSec, uptimeSeconds, disks, sampledAt: new Date().toISOString() };
}

/** Cached-result lifetime; a fresh exec runs after expiry. */
export const METRICS_TTL_MS = 3_000;

export type SessionMetricsProvider = (sessionId: string) => Promise<HostMetrics | null>;

/** TTL-cached, inflight-deduplicated metrics poller over the session's shell handle. */
export function createSessionMetrics(getShell: (id: string) => ShellHandle | null, opts: { ttlMs?: number; command?: string } = {}): SessionMetricsProvider {
  const ttlMs = opts.ttlMs ?? METRICS_TTL_MS;
  const command = opts.command ?? METRICS_COMMAND;
  const cache = new Map<string, { value: HostMetrics | null; at: number }>();
  const inflight = new Map<string, Promise<HostMetrics | null>>();
  return (sessionId) => {
    const cached = cache.get(sessionId);
    if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.value);
    const pending = inflight.get(sessionId);
    if (pending) return pending;
    const promise = (async (): Promise<HostMetrics | null> => {
      const shell = getShell(sessionId);
      if (!shell?.exec) return null;
      try {
        return parseMetricsOutput(await shell.exec(command));
      } catch {
        return null; // closed session, timeout, non-Linux host: the UI just hides the segments
      }
    })();
    inflight.set(sessionId, promise);
    void promise.then((value) => {
      cache.set(sessionId, { value, at: Date.now() });
      inflight.delete(sessionId);
    });
    return promise;
  };
}
