// Desktop (rdp/vnc) session management: in-memory sessions (never persisted),
// the guacd handshake, and the bidirectional Guacamole relay between guacd TCP
// and the client WebSocket.
//
// Passwords are resolved from the encrypted store and used ONLY inside the
// guacd handshake — they are never logged, never placed in error messages and
// never sent to the client.

import { Socket, connect as netConnect } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import type { WebSocket, RawData } from 'ws';
import type { Store, HostRow } from '@remotedeck/core/store';
import { resolveTransportTarget } from '@remotedeck/core/session/target';
import { encodeInstruction, GuacParser, type GuacInstruction } from './guac-protocol.js';

/** guacd connect timeout (design: fail fast so the client gets an error). */
export const GUACD_CONNECT_TIMEOUT_MS = 5_000;
/** A pending session with no WebSocket attached is cleaned up after this long. */
export const DESKTOP_PENDING_TIMEOUT_MS = 60_000;
/** How long to wait for guacd's `ready` after `connect`. */
export const GUACD_READY_TIMEOUT_MS = 15_000;
/**
 * Guacamole status 0x0200 SERVER_ERROR (512): guacd is part of the RemoteDeck
 * server side, so "guacd down / protocol broken" is a server error. guacd itself
 * reports 0x0207/0x0208 when the remote PC is unreachable.
 */
export const GUAC_STATUS_SERVER_ERROR = '512';
/** Guacamole status 0x0202 UPSTREAM_TIMEOUT (514): guacd never sent `ready`. */
export const GUAC_STATUS_UPSTREAM_TIMEOUT = '514';

/** Backpressure: pause the guacd socket above this outbound buffer… */
const WS_PAUSE_BUFFERED_BYTES = 8 * 1024 * 1024;
/** …and resume once it drains below this. */
const WS_RESUME_BUFFERED_BYTES = 2 * 1024 * 1024;
const WS_RESUME_POLL_MS = 50;

const WS_OPEN = 1;

/** Handshake-only opcodes are server-issued; a client sending them is dropped. */
const CLIENT_BLOCKED_OPCODES = new Set(['select', 'connect', 'audio', 'video', 'image', 'timezone']);

export interface DesktopSession {
  id: string;
  hostId: string;
  protocol: 'rdp' | 'vnc';
  width: number;
  height: number;
  dpi: number;
  createdAt: string;
  state: 'pending' | 'connecting' | 'open' | 'closed';
}

/** Injectable guacd TCP connection factory (tests supply a fake guacd target). */
export type GuacdConnect = (target: { host: string; port: number }) => Promise<Socket>;

export function defaultGuacdConnect(timeoutMs = GUACD_CONNECT_TIMEOUT_MS): GuacdConnect {
  return ({ host, port }) => new Promise((resolve, reject) => {
    const socket = netConnect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      const e: any = new Error('guacd connection timed out');
      e.code = 'timeout';
      reject(e);
    }, timeoutMs);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

function codeError(code: string, message: string): Error {
  const e: any = new Error(message);
  e.code = code;
  return e;
}

interface DesktopRecord {
  session: DesktopSession;
  guacd?: Socket;
  /** Closes the attached client WS (set by attach()). */
  closeWs?: () => void;
  pendingTimer?: NodeJS.Timeout;
}

export interface DesktopSessionManagerDeps {
  store: Store;
  guacd: { host: string; port: number };
  guacdConnect?: GuacdConnect;
  pendingTimeoutMs?: number;
  readyTimeoutMs?: number;
}

export class DesktopSessionManager {
  private records = new Map<string, DesktopRecord>();
  private guacdConnect: GuacdConnect;
  private store: Store;
  private pendingTimeoutMs: number;
  private readyTimeoutMs: number;
  private guacdTarget: { host: string; port: number };

  constructor(deps: DesktopSessionManagerDeps) {
    this.store = deps.store;
    this.guacdTarget = deps.guacd;
    this.guacdConnect = deps.guacdConnect ?? defaultGuacdConnect();
    this.pendingTimeoutMs = deps.pendingTimeoutMs ?? DESKTOP_PENDING_TIMEOUT_MS;
    this.readyTimeoutMs = deps.readyTimeoutMs ?? GUACD_READY_TIMEOUT_MS;
  }

  create(input: { hostId: string; width: number; height: number; dpi?: number }): DesktopSession {
    const host = this.store.getHost(input.hostId);
    if (!host) throw codeError('not_found', 'host not found');
    if (host.protocol === 'ssh') throw codeError('bad_request', 'host protocol is not a desktop protocol (rdp|vnc)');
    // A Windows client OS allows only ONE concurrent session, so a second
    // session for the same host tears the previous one down first (WS + guacd).
    for (const record of [...this.records.values()]) {
      if (record.session.hostId === host.id && record.session.state !== 'closed') {
        this.close(record.session.id);
      }
    }
    const session: DesktopSession = {
      id: randomUUID(),
      hostId: host.id,
      protocol: host.protocol,
      width: input.width,
      height: input.height,
      dpi: input.dpi ?? 96,
      createdAt: new Date().toISOString(),
      state: 'pending',
    };
    const record: DesktopRecord = { session };
    record.pendingTimer = setTimeout(() => {
      const cur = this.records.get(session.id);
      if (cur && cur.session.state === 'pending') this.close(session.id);
    }, this.pendingTimeoutMs);
    record.pendingTimer.unref?.();
    this.records.set(session.id, record);
    return session;
  }

  get(id: string): DesktopSession | null {
    return this.records.get(id)?.session ?? null;
  }

  list(): DesktopSession[] {
    return [...this.records.values()].map((r) => r.session);
  }

  close(id: string): boolean {
    const record = this.records.get(id);
    if (!record) return false;
    if (record.pendingTimer) { clearTimeout(record.pendingTimer); record.pendingTimer = undefined; }
    record.session.state = 'closed';
    if (record.guacd) { try { record.guacd.destroy(); } catch { /* already gone */ } record.guacd = undefined; }
    if (record.closeWs) { try { record.closeWs(); } catch { /* already gone */ } record.closeWs = undefined; }
    this.records.delete(id);
    return true;
  }

  /** Close every session belonging to a host (host deleted). */
  closeHost(hostId: string): void {
    for (const id of [...this.records.keys()]) {
      if (this.records.get(id)?.session.hostId === hostId) this.close(id);
    }
  }

  /** Server shutdown. */
  closeAll(): void {
    for (const id of [...this.records.keys()]) this.close(id);
  }

  /**
   * Wire an authenticated client WebSocket to a session: run the guacd
   * handshake, then relay in both directions until either side closes.
   */
  attach(sessionId: string, ws: WebSocket): void {
    const record = this.records.get(sessionId);
    if (!record || record.session.state === 'closed') {
      try { ws.close(1008, 'unknown desktop session'); } catch { /* already gone */ }
      return;
    }
    const session = record.session;
    session.state = 'connecting';
    if (record.pendingTimer) { clearTimeout(record.pendingTimer); record.pendingTimer = undefined; }
    record.closeWs = () => { try { ws.close(1000); } catch { /* already gone */ } };

    const host = this.store.getHost(session.hostId);
    if (!host) {
      try { ws.close(1008, 'host gone'); } catch { /* */ }
      this.close(sessionId);
      return;
    }
    let password: string | undefined;
    try {
      if (host.credentialId) {
        // Desktop hosts only support password credentials; key/agent material is
        // rejected fail-closed by resolveTransportTarget (agent) or here (key).
        const target = resolveTransportTarget(this.store, host.id, null);
        if (target.privateKey) {
          throw codeError('not_supported', 'desktop hosts only support password credentials');
        }
        password = target.password;
      }
    } catch (err: any) {
      this.sendErrorAndClose(ws, err.message ?? 'credential error', '400');
      this.close(sessionId);
      return;
    }

    this.guacdConnect({ host: this.guacdTarget.host, port: this.guacdTarget.port }).then(
      (socket) => this.relay(record, host, password, ws, socket),
      () => {
        // Never include host details or credentials in the client-facing message.
        this.sendErrorAndClose(ws, 'guacd에 연결할 수 없습니다', GUAC_STATUS_SERVER_ERROR);
        this.close(sessionId);
      },
    );
  }

  private sendErrorAndClose(ws: WebSocket, message: string, status: string): void {
    if (ws.readyState === WS_OPEN) {
      try { ws.send(encodeInstruction('error', message, status)); } catch { /* */ }
    }
    try { ws.close(1000); } catch { /* already gone */ }
  }

  /**
   * The full guacd handshake + relay loop for an attached client socket.
   */
  private relay(record: DesktopRecord, host: HostRow, password: string | undefined, ws: WebSocket, socket: Socket): void {
    const session = record.session;
    record.guacd = socket;
    // Step 1 of the handshake: announce the protocol so guacd answers with `args`.
    socket.write(encodeInstruction('select', session.protocol));
    const decoder = new StringDecoder('utf8');
    const parser = new GuacParser();
    // Handshake state: 'args' pending → waiting for ready → relaying.
    let phase: 'handshake' | 'ready' | 'relay' = 'handshake';
    let paused = false;
    let resumeTimer: NodeJS.Timeout | undefined;

    // The whole handshake (select → args → connect → ready) must finish in time;
    // otherwise a stalled guacd would hold the client socket open forever.
    let readyTimer: NodeJS.Timeout | undefined = setTimeout(() => {
      readyTimer = undefined;
      if (phase === 'relay') return;
      if (ws.readyState === WS_OPEN) {
        try { ws.send(encodeInstruction('error', '원격 PC 연결이 시간 안에 끝나지 않았습니다', GUAC_STATUS_UPSTREAM_TIMEOUT)); } catch { /* */ }
      }
      try { ws.close(1000); } catch { /* */ }
      teardown();
    }, this.readyTimeoutMs);
    readyTimer.unref?.();

    const cleanup = (): void => {
      if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = undefined; }
      if (readyTimer) { clearTimeout(readyTimer); readyTimer = undefined; }
    };
    const teardown = (): void => {
      cleanup();
      try { socket.destroy(); } catch { /* */ }
      this.close(session.id);
    };

    const sendToClient = (text: string): void => {
      if (ws.readyState !== WS_OPEN) return;
      try { ws.send(text); } catch { /* */ }
      if (!paused && ws.bufferedAmount > WS_PAUSE_BUFFERED_BYTES) {
        paused = true;
        socket.pause();
        resumeTimer = setInterval(() => {
          if (ws.readyState !== WS_OPEN || ws.bufferedAmount < WS_RESUME_BUFFERED_BYTES) {
            clearInterval(resumeTimer);
            resumeTimer = undefined;
            paused = false;
            if (ws.readyState === WS_OPEN) socket.resume();
          }
        }, WS_RESUME_POLL_MS);
        resumeTimer.unref?.();
      }
    };

    const failFromGuacd = (instruction: GuacInstruction): void => {
      // Forward guacd's error verbatim (it never contains credentials) and close.
      if (ws.readyState === WS_OPEN) { try { ws.send(instruction.raw); } catch { /* */ } }
      try { ws.close(1000); } catch { /* */ }
      teardown();
    };

    const handleGuacdInstruction = (instruction: GuacInstruction): void => {
      if (phase === 'handshake') {
        if (instruction.opcode === 'args') {
          phase = 'ready';
          socket.write(encodeInstruction('size', String(session.width), String(session.height), String(session.dpi)));
          socket.write(encodeInstruction('audio'));
          socket.write(encodeInstruction('video'));
          socket.write(encodeInstruction('image', 'image/png', 'image/jpeg', 'image/webp'));
          socket.write(encodeInstruction('timezone', 'Asia/Seoul'));
          socket.write(encodeInstruction('connect', ...mapConnectArgs(instruction.args, host, password, session)));
          return;
        }
        if (instruction.opcode === 'error') { failFromGuacd(instruction); return; }
        return; // anything else pre-args is ignored
      }
      if (phase === 'ready') {
        if (instruction.opcode === 'ready') {
          phase = 'relay';
          session.state = 'open';
          if (readyTimer) { clearTimeout(readyTimer); readyTimer = undefined; }
          // Tunnel-internal uuid command: guacamole-common-js WebSocketTunnel
          // needs this as the first server message to enter the OPEN state.
          sendToClient(`0.,${[...session.id].length}.${session.id};`);
          return;
        }
        if (instruction.opcode === 'error') { failFromGuacd(instruction); return; }
        return; // guacd streams nothing else before ready
      }
      // phase === 'relay': handled in batches by the data listener below.
    };

    socket.on('data', (buf: Buffer) => {
      let instructions: GuacInstruction[];
      try {
        instructions = parser.push(decoder.write(buf));
      } catch {
        if (ws.readyState === WS_OPEN) {
          try { ws.send(encodeInstruction('error', 'guacd protocol error', GUAC_STATUS_SERVER_ERROR)); } catch { /* */ }
        }
        try { ws.close(1000); } catch { /* */ }
        teardown();
        return;
      }
      // Relay phase: every complete instruction from this TCP read goes out as ONE
      // WS frame (a desktop update is hundreds of small draw/blob instructions; one
      // frame each would swamp the socket). A partial instruction never leaves.
      let batch = '';
      for (const instruction of instructions) {
        if (phase === 'relay') batch += instruction.raw;
        else handleGuacdInstruction(instruction);
      }
      if (batch) sendToClient(batch);
    });
    // guacd closed: the desktop session is gone (no detach concept) — close the WS.
    socket.on('close', () => {
      if (ws.readyState === WS_OPEN) { try { ws.close(1000); } catch { /* */ } }
      cleanup();
      this.close(session.id);
    });
    socket.on('error', () => { /* the close event follows */ });

    ws.on('message', (data: RawData) => {
      if (phase !== 'relay') return; // clients do not participate in the handshake
      const text = data.toString();
      let instructions: GuacInstruction[];
      try {
        instructions = new GuacParser().push(text);
      } catch { return; } // malformed client frame: drop it
      // Check EVERY instruction: a frame may carry several, and only checking the
      // first would let `4.size,...;6.select,...;` smuggle a handshake opcode in.
      let toGuacd = '';
      for (const instruction of instructions) {
        if (instruction.opcode === '') {
          // Tunnel-internal command (e.g. ping): answer to the client, never to guacd.
          sendToClient(instruction.raw);
        } else if (!CLIENT_BLOCKED_OPCODES.has(instruction.opcode)) {
          // `size` (resize) and input/clipboard instructions are relayed verbatim.
          toGuacd += instruction.raw;
        }
      }
      if (toGuacd) { try { socket.write(toGuacd); } catch { /* */ } }
    });
    // WS closed: no detach concept — destroy the guacd socket immediately.
    ws.on('close', () => {
      cleanup();
      try { socket.destroy(); } catch { /* */ }
      this.close(session.id);
    });
    ws.on('error', () => { /* the close event follows */ });
  }
}

/**
 * Map guacd's `args` names to connect values, in the RECEIVED order (guacd may
 * scramble it). `VERSION_*` names echo the version guacd announced. Unmapped
 * names become empty strings. The password never appears anywhere else.
 */
export function mapConnectArgs(argNames: string[], host: HostRow, password: string | undefined, session: DesktopSession): string[] {
  void session;
  const options = host.options ?? {};
  const values: Record<string, string> = {
    hostname: host.hostname,
    port: String(host.port),
    username: host.username,
    password: password ?? '',
  };
  if (host.protocol === 'rdp') {
    values.domain = options.domain ?? '';
    values.security = options.security ?? 'any';
    values['ignore-cert'] = options.ignoreCert === false ? 'false' : 'true';
    values['resize-method'] = 'display-update';
    values['enable-font-smoothing'] = 'true';
    values['server-layout'] = 'ko-kr-qwerty';
  }
  // vnc: no extras — macOS screen sharing chokes on them; color-depth stays empty.
  if (options.clipboard === false) {
    values['disable-copy'] = 'true';
    values['disable-paste'] = 'true';
  }
  return argNames.map((name) => (name.startsWith('VERSION_') ? name : values[name] ?? ''));
}
