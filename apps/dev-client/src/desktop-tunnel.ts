// Guacamole tunnel over RemoteDeck's desktop WebSocket.
//
// The library's WebSocketTunnel hard-codes the "guacamole" subprotocol, but
// core-server authenticates the upgrade with a single-use ticket carried as the
// `remotedeck.v1.<ticket>` subprotocol (the API token never enters a URL). So
// this tunnel opens the socket itself and speaks the same wire format.
//
// Server contract (apps/core-server/src/desktop/desktop-manager.ts):
// - after guacd is ready the first frame is the internal `0.,<len>.<uuid>;`
//   instruction, which moves the tunnel to OPEN;
// - each frame holds only complete instructions (possibly several);
// - an internal instruction sent by the client (e.g. ping) is echoed back.

import { Guacamole, type GuacamoleTypes } from './guac.js';

export interface GuacInstruction { opcode: string; args: string[] }

/** Encode one instruction; element lengths count Unicode code points. */
export function encodeGuacInstruction(opcode: string, ...args: Array<string | number>): string {
  return [opcode, ...args].map((value) => {
    const text = String(value);
    return `${[...text].length}.${text}`;
  }).join(',') + ';';
}

/**
 * Parse one WS frame into instructions. Frames never split an instruction, so
 * an incomplete or malformed frame is an error (thrown), not buffered.
 */
export function parseGuacFrame(frame: string): GuacInstruction[] {
  const out: GuacInstruction[] = [];
  let i = 0;
  while (i < frame.length) {
    const elements: string[] = [];
    for (;;) {
      const dot = frame.indexOf('.', i);
      if (dot < 0) throw new Error('incomplete instruction');
      const length = Number(frame.slice(i, dot));
      if (!Number.isInteger(length) || length < 0 || dot === i) throw new Error('bad element length');
      let end = dot + 1;
      for (let n = 0; n < length; n++) {
        if (end >= frame.length) throw new Error('incomplete instruction');
        const code = frame.charCodeAt(end);
        end += code >= 0xd800 && code <= 0xdbff ? 2 : 1;
      }
      if (end >= frame.length) throw new Error('incomplete instruction');
      elements.push(frame.slice(dot + 1, end));
      const sep = frame[end];
      i = end + 1;
      if (sep === ';') break;
      if (sep !== ',') throw new Error('bad element separator');
    }
    out.push({ opcode: elements[0], args: elements.slice(1) });
  }
  return out;
}

/** What the tunnel needs from the SDK client (kept narrow for tests). */
export interface DesktopTunnelDeps {
  sessionId: string;
  issueTicket: (sessionId: string) => Promise<{ ticket: string }>;
  wsUrl: (sessionId: string) => string;
  /** Injectable for tests. */
  createSocket?: (url: string, protocols: string[]) => WebSocket;
  pingIntervalMs?: number;
}

export const DESKTOP_WS_SUBPROTOCOL_PREFIX = 'remotedeck.v1.';
const PING_INTERVAL_MS = 500;

type TunnelInstance = GuacamoleTypes.Tunnel & {
  setState(state: number): void;
  setUUID(uuid: string): void;
};

/**
 * Build a Guacamole.Tunnel backed by the RemoteDeck desktop WebSocket.
 * Guacamole.Tunnel assigns its methods as own properties in the constructor,
 * so overrides must be assigned the same way (prototype methods would be
 * shadowed).
 */
export function createDesktopTunnel(deps: DesktopTunnelDeps): GuacamoleTypes.Tunnel {
  const State = (Guacamole.Tunnel as any).State as { CONNECTING: number; OPEN: number; CLOSED: number; UNSTABLE: number };
  const StatusCode = (Guacamole.Status as any).Code as Record<string, GuacamoleTypes.Status.Code>;
  const tunnel = new (Guacamole.Tunnel as any)() as TunnelInstance;
  const createSocket = deps.createSocket ?? ((url, protocols) => new WebSocket(url, protocols));
  const pingIntervalMs = deps.pingIntervalMs ?? PING_INTERVAL_MS;

  let socket: WebSocket | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let receiveTimer: ReturnType<typeof setTimeout> | null = null;
  let unstableTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const clearTimers = (): void => {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (receiveTimer) { clearTimeout(receiveTimer); receiveTimer = null; }
    if (unstableTimer) { clearTimeout(unstableTimer); unstableTimer = null; }
  };

  const closeWith = (status: GuacamoleTypes.Status | null): void => {
    if (closed) return;
    closed = true;
    clearTimers();
    if (socket) { try { socket.close(); } catch { /* already gone */ } socket = null; }
    if (status && tunnel.onerror) tunnel.onerror(status);
    tunnel.setState(State.CLOSED);
  };

  // Same liveness policy as the library: UNSTABLE after unstableThreshold of
  // silence, closed with a timeout status after receiveTimeout.
  const resetReceiveTimers = (): void => {
    if (receiveTimer) clearTimeout(receiveTimer);
    if (unstableTimer) clearTimeout(unstableTimer);
    if (tunnel.state === State.UNSTABLE) tunnel.setState(State.OPEN);
    receiveTimer = setTimeout(() => {
      closeWith(new Guacamole.Status(StatusCode.UPSTREAM_TIMEOUT, '서버 응답이 없습니다'));
    }, tunnel.receiveTimeout);
    unstableTimer = setTimeout(() => {
      if (tunnel.state === State.OPEN) tunnel.setState(State.UNSTABLE);
    }, tunnel.unstableThreshold);
  };

  tunnel.sendMessage = (...elements: unknown[]): void => {
    if (!socket || socket.readyState !== WebSocket.OPEN || !tunnel.isConnected()) return;
    if (elements.length === 0) return;
    const [opcode, ...args] = elements.map((value) => String(value));
    socket.send(encodeGuacInstruction(opcode, ...args));
  };

  tunnel.connect = (): void => {
    closed = false;
    tunnel.setState(State.CONNECTING);
    deps.issueTicket(deps.sessionId).then(({ ticket }) => {
      if (closed) return;
      const ws = createSocket(deps.wsUrl(deps.sessionId), [DESKTOP_WS_SUBPROTOCOL_PREFIX + ticket]);
      socket = ws;
      // No receive timers before OPEN: during the guacd handshake (RDP login can
      // take seconds) the server is silent and enforces its own ready timeout.
      ws.onmessage = (event: MessageEvent) => {
        let instructions: GuacInstruction[];
        try { instructions = parseGuacFrame(String(event.data)); }
        catch { closeWith(new Guacamole.Status(StatusCode.SERVER_ERROR, '서버가 잘못된 데이터를 보냈습니다')); return; }
        for (const { opcode, args } of instructions) {
          if (opcode === '') {
            // Internal: the first one carries the tunnel uuid and opens the tunnel.
            if (tunnel.uuid === null && args.length === 1) {
              tunnel.setUUID(args[0]);
              tunnel.setState(State.OPEN);
              if (!pingTimer) {
                pingTimer = setInterval(() => {
                  if (socket && socket.readyState === WebSocket.OPEN) socket.send(encodeGuacInstruction('', 'ping', Date.now()));
                }, pingIntervalMs);
              }
            }
            continue; // ping echoes only refresh the receive timers
          }
          tunnel.oninstruction?.(opcode, args);
        }
        if (!closed && tunnel.isConnected()) resetReceiveTimers();
      };
      ws.onclose = (event: CloseEvent) => {
        // 1000 after an error instruction: Guacamole.Client already reported it.
        if (event.code === 1000 || closed) { closeWith(null); return; }
        const status = event.code === 1008
          ? new Guacamole.Status(StatusCode.CLIENT_UNAUTHORIZED, '접속 권한 확인에 실패했습니다')
          : new Guacamole.Status(StatusCode.UPSTREAM_NOT_FOUND, '서버와 연결이 끊겼습니다');
        closeWith(status);
      };
      ws.onerror = () => { /* onclose follows with the code */ };
    }, () => {
      closeWith(new Guacamole.Status(StatusCode.CLIENT_UNAUTHORIZED, '접속 티켓을 받지 못했습니다'));
    });
  };

  tunnel.disconnect = (): void => { closeWith(null); };

  return tunnel;
}
