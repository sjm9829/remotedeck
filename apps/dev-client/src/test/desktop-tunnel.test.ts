import { describe, it, expect } from 'vitest';
import { Guacamole } from '../guac.js';
import { createDesktopTunnel, encodeGuacInstruction, parseGuacFrame } from '../desktop-tunnel.js';

const State = (Guacamole.Tunnel as unknown as { State: { CONNECTING: number; OPEN: number; CLOSED: number; UNSTABLE: number } }).State;
const StatusCode = (Guacamole.Status as unknown as { Code: Record<string, number> }).Code;

describe('parseGuacFrame', () => {
  it('parses several instructions in one frame', () => {
    expect(parseGuacFrame('4.size,4.1280,4.1024;3.png,1.0,1.0;')).toEqual([
      { opcode: 'size', args: ['1280', '1024'] },
      { opcode: 'png', args: ['0', '0'] },
    ]);
  });

  it('round-trips Hangul and emoji through encode/parse', () => {
    expect(encodeGuacInstruction('name', '가')).toBe('4.name,1.가;');
    const frame = encodeGuacInstruction('name', '😀') + encodeGuacInstruction('utf8', '한글😀');
    expect(parseGuacFrame(frame)).toEqual([
      { opcode: 'name', args: ['😀'] },
      { opcode: 'utf8', args: ['한글😀'] },
    ]);
  });

  it('throws on a truncated frame', () => {
    expect(() => parseGuacFrame('4.pin')).toThrow();
    expect(() => parseGuacFrame('4.ping,3.abc')).toThrow();
  });

  it('throws on a bad element length', () => {
    expect(() => parseGuacFrame('x.ping;')).toThrow();
  });
});

describe('encodeGuacInstruction', () => {
  it('prefixes each element with its code-point length', () => {
    expect(encodeGuacInstruction('key', 1, '65')).toBe('3.key,1.1,2.65;');
  });
});

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string, public protocols: string[]) {}
  send(data: string): void { this.sent.push(data); }
  close(): void { this.readyState = FakeWebSocket.CLOSED; }
  serverOpen(frame: string): void { this.readyState = FakeWebSocket.OPEN; this.onmessage?.({ data: frame }); }
  receive(frame: string): void { this.onmessage?.({ data: frame }); }
}

function makeTunnel(socketRef: { current: FakeWebSocket | null }) {
  const states: number[] = [];
  const instructions: Array<{ opcode: string; args: string[] }> = [];
  const errors: Array<{ code: number; message: string }> = [];
  const tunnel = createDesktopTunnel({
    sessionId: 'ds1',
    issueTicket: async () => ({ ticket: 'tk1' }),
    wsUrl: (sessionId) => `ws://core/ws/desktop/${sessionId}`,
    createSocket: (url, protocols) => {
      socketRef.current = new FakeWebSocket(url, protocols);
      return socketRef.current as unknown as WebSocket;
    },
    pingIntervalMs: 3_600_000,
  });
  tunnel.onstatechange = (state: number) => states.push(state);
  (tunnel as { oninstruction?: (opcode: string, args: string[]) => void }).oninstruction = (opcode, args) => instructions.push({ opcode, args });
  (tunnel as unknown as { onerror?: (status: { code: number; message?: string }) => void }).onerror = (status) => errors.push({ code: status.code, message: status.message ?? '' });
  return { tunnel, states, instructions, errors };
}

describe('createDesktopTunnel', () => {
  it('connects with the ticket subprotocol, opens on the uuid instruction, and dispatches instructions', async () => {
    const socketRef: { current: FakeWebSocket | null } = { current: null };
    const { tunnel, states, instructions } = makeTunnel(socketRef);
    tunnel.connect();
    await Promise.resolve();
    await Promise.resolve();
    const socket = socketRef.current!;
    expect(socket.url).toBe('ws://core/ws/desktop/ds1');
    expect(socket.protocols).toEqual(['remotedeck.v1.tk1']);
    expect(tunnel.state).toBe(State.CONNECTING);

    socket.serverOpen('0.,5.uuid1;');
    expect(tunnel.state).toBe(State.OPEN);
    expect(tunnel.uuid).toBe('uuid1');
    expect(states).toEqual([State.CONNECTING, State.OPEN]);

    socket.receive('5.label,3.red;4.size,4.1280,4.1024;');
    expect(instructions).toEqual([
      { opcode: 'label', args: ['red'] },
      { opcode: 'size', args: ['1280', '1024'] },
    ]);

    // A later internal instruction is a ping echo, not a second open.
    socket.receive('0.,4.ping;');
    expect(tunnel.uuid).toBe('uuid1');

    tunnel.sendMessage('key', '1', '65');
    expect(socket.sent).toContain('3.key,1.1,2.65;');
    tunnel.disconnect();
  });

  it('reports an error and closes on a 1008 close', async () => {
    const socketRef: { current: FakeWebSocket | null } = { current: null };
    const { tunnel, errors } = makeTunnel(socketRef);
    tunnel.connect();
    await Promise.resolve();
    await Promise.resolve();
    const socket = socketRef.current!;
    socket.serverOpen('0.,5.uuid1;');
    socket.onclose?.({ code: 1008 });
    expect(tunnel.state).toBe(State.CLOSED);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe(StatusCode.CLIENT_UNAUTHORIZED);
  });

  it('closes without an error on a clean 1000 close', async () => {
    const socketRef: { current: FakeWebSocket | null } = { current: null };
    const { tunnel, errors } = makeTunnel(socketRef);
    tunnel.connect();
    await Promise.resolve();
    await Promise.resolve();
    const socket = socketRef.current!;
    socket.serverOpen('0.,5.uuid1;');
    socket.onclose?.({ code: 1000 });
    expect(tunnel.state).toBe(State.CLOSED);
    expect(errors).toHaveLength(0);
  });

  it('fails with an authorization error when the ticket cannot be issued', async () => {
    const errors: Array<{ code: number; message: string }> = [];
    const states: number[] = [];
    const tunnel = createDesktopTunnel({
      sessionId: 'ds1',
      issueTicket: () => Promise.reject(new Error('401')),
      wsUrl: (sessionId) => `ws://core/ws/desktop/${sessionId}`,
    });
    tunnel.onstatechange = (state: number) => states.push(state);
    (tunnel as unknown as { onerror?: (status: { code: number; message?: string }) => void }).onerror = (status) => errors.push({ code: status.code, message: status.message ?? '' });
    tunnel.connect();
    await Promise.resolve();
    await Promise.resolve();
    expect(tunnel.state).toBe(State.CLOSED);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe(StatusCode.CLIENT_UNAUTHORIZED);
  });
});
