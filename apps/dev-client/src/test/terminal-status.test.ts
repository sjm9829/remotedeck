import { describe, expect, it } from 'vitest';
import { terminalStatusSegments } from '../terminal-status.js';

const host = { name: 'dev-server', username: 'sjm9829', hostname: '192.168.1.80', port: 22, hostKeyTrusted: true };

describe('terminal status segments', () => {
  // Host name and endpoint are duplicated from the workspace toolbar, so the
  // compact bar carries only state and session info.
  it('shows only the compact state segment for a trusted host', () => {
    const segments = terminalStatusSegments(host, { status: '연결됨', sessionId: null, latencyMs: null });
    expect(segments.map((s) => s.label)).toEqual(['상태']);
    expect(segments[0].short).toBe('●');
    expect(segments[0].value).toBe('연결됨');
  });
  it('marks an untrusted host key', () => {
    const segments = terminalStatusSegments({ ...host, hostKeyTrusted: false }, { status: '대기', sessionId: null, latencyMs: null });
    expect(segments.map((s) => s.label)).toEqual(['상태', '호스트 키']);
    expect(segments[1].short).toBe('키');
    expect(segments[1].value).toBe('미확인');
  });
  it('adds session id and latency only when known', () => {
    const segments = terminalStatusSegments(host, { status: '연결됨', sessionId: 'abcd1234-ef56-7890-abcd-1234ef567890', latencyMs: 42 });
    expect(segments.map((s) => s.label)).toEqual(['상태', '세션', '지연']);
    expect(segments.map((s) => s.short)).toEqual(['●', '#', '⇄']);
    expect(segments[1].value).toBe('abcd1234');
    expect(segments[2].value).toBe('42ms');
  });
});
