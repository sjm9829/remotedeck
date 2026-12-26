import { Client } from 'ssh2';
import type { ConnectConfig } from 'ssh2';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { connect as netConnect, type Socket } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { SshTransport, ShellHandle, TransportTarget, ReverseTunnelHandle } from '@remotedeck/core/session/transport';
import { connectSsh } from './ssh-connect.js';
import { mapConnectError } from './ssh-errors.js';

class SshShellHandle extends EventEmitter implements ShellHandle {
  closed = false;
  private tunnelCleanups = new Set<() => void>();
  constructor(private readonly conn: Client, private readonly stream: any) { super(); }
  write(data: string): void { if (!this.closed) this.stream.write(data); }
  resize(rows: number, cols: number): void { if (!this.closed) this.stream.setWindow(rows, cols, 0, 0); }
  /** One-shot command on the session's own connection (separate exec channel). */
  exec(command: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closed) { const e = new Error('session is closed'); (e as any).code = 'session_closed'; reject(e); return; }
      this.conn.exec(command, (err: any, s: any) => {
        if (err) { reject(err); return; }
        let out = '';
        const timer = setTimeout(() => {
          try { s.close(); } catch { /* already closed */ }
          const e = new Error('metrics command timed out'); (e as any).code = 'timeout'; reject(e);
        }, 10_000);
        s.on('data', (d: Buffer) => { out += d.toString('utf8'); });
        s.stderr.resume(); // command output only; stderr would only duplicate diagnostics
        s.on('error', (e: any) => { clearTimeout(timer); reject(e); });
        s.on('close', () => { clearTimeout(timer); resolve(out); });
      });
    });
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const cleanup of this.tunnelCleanups) {
      try { cleanup(); } catch { /* best effort */ }
    }
    this.tunnelCleanups.clear();
    try { this.stream.end(); } catch { /* already ended */ }
    try { this.conn.end(); } catch { /* already ended */ }
    this.emit('close');
  }
  /**
   * SSH reverse (remote) tunnel: ask the remote server to listen on an
   * ephemeral 127.0.0.1 port (forwardIn) and pipe each accepted channel to the
   * local core-server address, so agents on firewalled/NAT hosts can reach the
   * API via http://127.0.0.1:<remotePort>.
   */
  openReverseTunnel(targetHost: string, targetPort: number): Promise<ReverseTunnelHandle> {
    return new Promise((resolve, reject) => {
      if (this.closed) { const e = new Error('session is closed'); (e as any).code = 'session_closed'; reject(e); return; }
      this.conn.forwardIn('127.0.0.1', 0, (err: any, remotePort?: number) => {
        if (err || !remotePort) { reject(err ?? new Error('reverse forward failed')); return; }
        const sockets = new Set<Socket>();
        const onTcp = (info: { destIP: string; destPort: number }, accept: () => any) => {
          if (info.destPort !== remotePort) return;
          const channel = accept();
          const local = netConnect(targetPort, targetHost);
          sockets.add(local);
          const cleanupPair = () => {
            sockets.delete(local);
            try { channel.end(); } catch {}
            try { local.destroy(); } catch {}
          };
          channel.pipe(local);
          local.pipe(channel);
          channel.on('error', cleanupPair);
          channel.on('close', cleanupPair);
          local.on('error', cleanupPair);
          local.on('close', cleanupPair);
        };
        this.conn.on('tcp connection', onTcp);
        let closedHandle = false;
        const close = (): void => {
          if (closedHandle) return;
          closedHandle = true;
          this.conn.removeListener('tcp connection', onTcp);
          for (const s of sockets) { try { s.destroy(); } catch {} }
          sockets.clear();
          try { this.conn.unforwardIn('127.0.0.1', remotePort, () => {}); } catch { /* already down */ }
          this.tunnelCleanups.delete(close);
        };
        this.tunnelCleanups.add(close);
        resolve({ remotePort, close });
      });
    });
  }
}

/**
 * OpenSSH-style host-key fingerprint: "SHA256:" + base64(SHA256(rawHostKey)).
 * Matches what `ssh-keygen -lf` reports for the raw server host key.
 */
export function toOpenSshFingerprint(rawHostKey: Buffer | string): string {
  const key = Buffer.isBuffer(rawHostKey) ? rawHostKey : Buffer.from(rawHostKey);
  // OpenSSH canonical form: base64 WITHOUT trailing '=' padding (ssh-keygen -lf).
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/g, '');
}

/** Constant-time string comparison (length-normalized via SHA-256 to avoid leaks). */
export function constantTimeEquals(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function buildAuth(target: TransportTarget): Partial<ConnectConfig> {
  if (target.password) return { password: target.password };
  if (target.privateKey) return { privateKey: target.privateKey };
  const e = new Error('no_credential: target has neither password nor privateKey');
  (e as any).code = 'not_supported';
  throw e;
}

export class Ssh2Transport implements SshTransport {
  private readonly readyTimeout: number;

  constructor(opts: { readyTimeoutMs?: number } = {}) {
    this.readyTimeout = opts.readyTimeoutMs ?? 10_000;
  }

  async observeFingerprint(target: TransportTarget): Promise<string> {
    // Shared connect (observe mode): KEX captures the host key; without credentials
    // authentication fails after the KEX, which connectSsh treats as success once the
    // fingerprint is seen. Connection-level failures map to stable, non-sensitive codes.
    let fp: string | null = null;
    let conn: Client;
    try {
      conn = await connectSsh(target, {
        skipAuth: true,
        resolveOnClose: true,
        keepaliveInterval: 0,
        keepaliveCountMax: 0,
        readyTimeoutMs: this.readyTimeout,
        onFingerprint: (f) => { fp = f; },
      });
    } catch (err) {
      if (fp) return fp; // host key still observed before the connection closed
      throw mapConnectError(err);
    }
    try { conn.end(); } catch { /* already ended */ }
    if (!fp) { const e = new Error('ssh_observe_failed'); (e as any).code = 'unreachable'; throw e; }
    return fp;
  }

  async connectShell(target: TransportTarget, expectedFingerprint: string): Promise<ShellHandle> {
    // Shared connect: auth + host-key-verify (fail-closed on mismatch) via connectSsh.
    // Connection/auth/fingerprint/timeout errors map to stable, non-sensitive codes.
    let conn: Client;
    try {
      conn = await connectSsh(target, {
        expectedFingerprint,
        keepaliveInterval: 10_000,
        keepaliveCountMax: 3,
        readyTimeoutMs: this.readyTimeout,
      });
    } catch (err) {
      throw mapConnectError(err);
    }
    let stream: any;
    try {
      stream = await new Promise((resolve, reject) => {
        conn.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err: any, s: any) => (err ? reject(err) : resolve(s)));
      });
    } catch (err) {
      try { conn.end(); } catch { /* already ended */ }
      // Post-connect channel-open failure (not a connect/auth/fingerprint issue).
      const e = err instanceof Error ? err : new Error('shell open failed');
      if ((e as any).code === undefined) (e as any).code = 'subsystem_failed';
      throw e;
    }
    const handle = new SshShellHandle(conn, stream);
    // A stateful decoder keeps multi-byte UTF-8 characters (Korean, emoji) that
    // straddle two SSH data chunks intact; per-chunk toString() emits U+FFFD.
    const decoder = new StringDecoder('utf8');
    stream.on('data', (d: Buffer) => { const text = decoder.write(d); if (text) handle.emit('output', text); });
    stream.on('error', () => handle.close());
    stream.on('close', () => handle.close());
    conn.on('close', () => handle.close());
    return handle;
  }
}