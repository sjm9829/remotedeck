// Host reachability (liveness): a KEX-only SSH connect (observeFingerprint) tells
// us the host is up and answering SSH without attempting authentication. Results
// are cached for a short TTL and per-host attempts are deduplicated so several
// UI polls never burst the same host. All failures resolve (never throw) with a
// stable error code so the UI can show a red LED with a reason.

import type { SshTransport, TransportTarget } from '@remotedeck/core/session/transport';

export interface LivenessHost {
  id: string;
  hostname: string;
  port: number;
  username: string;
}

export interface HostLivenessResult {
  alive: boolean;
  code: string;
  checkedAt: number;
}

export interface LivenessChecker {
  (host: LivenessHost): Promise<HostLivenessResult>;
}

/** Serve cached results for this long; a fresh probe starts after expiry. */
export const LIVENESS_TTL_MS = 5_000;

export function createLivenessChecker(transport: SshTransport, opts: { ttlMs?: number } = {}): LivenessChecker {
  const ttlMs = opts.ttlMs ?? LIVENESS_TTL_MS;
  const inflight = new Map<string, Promise<HostLivenessResult>>();
  const done = new Map<string, { result: HostLivenessResult; at: number }>();
  return (host) => {
    const cached = done.get(host.id);
    if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.result);
    const pending = inflight.get(host.id);
    if (pending) return pending;
    const target: TransportTarget = { host: host.hostname, port: host.port, username: host.username };
    const promise = (async (): Promise<HostLivenessResult> => {
      try {
        await transport.observeFingerprint(target);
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
