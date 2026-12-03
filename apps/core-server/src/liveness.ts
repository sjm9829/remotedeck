// Host reachability (liveness). SSH hosts are probed with a KEX-only SSH connect
// (observeFingerprint) which tells us the host is up and answering SSH without
// attempting authentication. Remote-desktop hosts (rdp/vnc) never speak SSH, so
// they are probed with a plain TCP connect instead (injectable for tests).
// Results are cached for a short TTL and per-host attempts are deduplicated so
// several UI polls never burst the same host. All failures resolve (never throw)
// with a stable error code so the UI can show a red LED with a reason.

import type { SshTransport, TransportTarget } from '@remotedeck/core/session/transport';
import type { HostProtocol } from '@remotedeck/core/store';

export interface LivenessHost {
  id: string;
  hostname: string;
  port: number;
  username: string;
  /** Absent => treat as ssh (legacy callers). */
  protocol?: HostProtocol;
}

/** Serve cached results for this long; a fresh probe starts after expiry. */
export const LIVENESS_TTL_MS = 5_000;

export interface HostLivenessResult {
  alive: boolean;
  code: string;
  checkedAt: number;
}

export interface LivenessChecker {
  (host: LivenessHost): Promise<HostLivenessResult>;
}

/** Default TCP connect timeout for non-SSH (desktop) probes. */
export const DESKTOP_PROBE_TIMEOUT_MS = 3_000;

/**
 * A plain TCP reachability probe for remote-desktop hosts: resolves when the
 * connection is established within the timeout, otherwise rejects with a stable
 * code ('timeout' | 'unreachable'). Injectable so tests can stub it.
 */
export type TcpProbe = (target: { hostname: string; port: number }) => Promise<void>;

export function createTcpProbe(timeoutMs = DESKTOP_PROBE_TIMEOUT_MS): TcpProbe {
  return (target) => new Promise<void>((resolve, reject) => {
    // Lazy import keeps this module loadable without node:net in browser-ish bundles.
    void import('node:net').then(({ connect }) => {
      const socket = connect({ host: target.hostname, port: target.port });
      const settle = (err: Error | null, code?: string) => {
        socket.destroy();
        if (err) { (err as any).code = (err as any).code ?? code ?? 'unreachable'; reject(err); }
        else resolve();
      };
      socket.setTimeout(timeoutMs, () => {
        const e: any = new Error('probe timed out'); e.code = 'timeout'; settle(e, 'timeout');
      });
      socket.once('connect', () => settle(null));
      socket.once('error', (err: any) => settle(err, err?.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable'));
    }, reject);
  });
}

export function createLivenessChecker(transport: SshTransport, opts: { ttlMs?: number; tcpProbe?: TcpProbe } = {}): LivenessChecker {
  const ttlMs = opts.ttlMs ?? LIVENESS_TTL_MS;
  const tcpProbe = opts.tcpProbe ?? createTcpProbe();
  const inflight = new Map<string, Promise<HostLivenessResult>>();
  const done = new Map<string, { result: HostLivenessResult; at: number }>();
  return (host) => {
    const cached = done.get(host.id);
    if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.result);
    const pending = inflight.get(host.id);
    if (pending) return pending;
    const isDesktop = host.protocol !== undefined && host.protocol !== 'ssh';
    const promise = (async (): Promise<HostLivenessResult> => {
      try {
        if (isDesktop) {
          // Desktop hosts never speak SSH: a KEX probe would fail even on a live
          // machine, so a plain TCP connect is the reachability signal.
          await tcpProbe({ hostname: host.hostname, port: host.port });
        } else {
          const target: TransportTarget = { host: host.hostname, port: host.port, username: host.username };
          await transport.observeFingerprint(target);
        }
        return { alive: true, code: 'ok', checkedAt: Date.now() };
      } catch (err: any) {
        return { alive: false, code: err?.code ?? 'unreachable', checkedAt: Date.now() };
      }
    })();
    inflight.set(host.id, promise);
    void promise.then((result) => {
      done.set(host.id, { result, at: Date.now() });
      inflight.delete(host.id);
    });
    return promise;
  };
}
