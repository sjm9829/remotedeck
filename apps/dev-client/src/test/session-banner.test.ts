import { describe, expect, it } from 'vitest';
import { sessionBannerRows } from '../session-banner.js';

const host = { name: 'dev-server', username: 'sjm9829', hostname: '192.168.1.80', port: 22, hostKeyTrusted: true };

describe('session banner rows', () => {
  it('always shows host, endpoint, state and key trust', () => {
    const rows = sessionBannerRows(host, { status: '연결됨', sessionId: null, latencyMs: null });
    expect(rows.map((r) => r.label)).toEqual(['호스트', '접속', '상태', '호스트 키']);
    expect(rows[1].value).toBe('sjm9829@192.168.1.80:22');
    expect(rows[3].value).toBe('신뢰됨');
  });
  it('marks an untrusted host key', () => {
    const rows = sessionBannerRows({ ...host, hostKeyTrusted: false }, { status: '대기', sessionId: null, latencyMs: null });
    expect(rows[3].value).toBe('미확인');
  });
  it('adds session id and latency only when known', () => {
    const rows = sessionBannerRows(host, { status: '연결됨', sessionId: 'abcd1234-ef56-7890-abcd-1234ef567890', latencyMs: 42 });
    expect(rows.map((r) => r.label)).toEqual(['호스트', '접속', '상태', '호스트 키', '세션', '지연']);
    expect(rows[4].value).toBe('abcd1234');
    expect(rows[5].value).toBe('42ms');
  });
});
