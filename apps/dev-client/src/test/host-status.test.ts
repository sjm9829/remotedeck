import { describe, it, expect } from 'vitest';
import { hostLedLabel, hostLedStatus } from '../host-status.js';

describe('hostLedStatus', () => {
  it('a live tab status wins over everything', () => {
    expect(hostLedStatus('connected', { alive: false, code: 'refused' })).toBe('connected');
    expect(hostLedStatus('connecting', { alive: true, code: 'ok' })).toBe('connecting');
    expect(hostLedStatus('error', undefined)).toBe('error');
  });

  it('an idle tab falls back to reachability', () => {
    expect(hostLedStatus('idle', { alive: true, code: 'ok' })).toBe('reachable');
    expect(hostLedStatus('idle', { alive: false, code: 'refused' })).toBe('unreachable');
    expect(hostLedStatus(undefined, { alive: true, code: 'ok' })).toBe('reachable');
  });

  it('no tab and no probe data is idle', () => {
    expect(hostLedStatus(undefined, undefined)).toBe('idle');
    expect(hostLedStatus('idle', undefined)).toBe('idle');
  });
});

describe('hostLedLabel', () => {
  it('labels the live statuses', () => {
    expect(hostLedLabel('connected')).toBe('연결됨');
    expect(hostLedLabel('connecting')).toBe('연결 중');
    expect(hostLedLabel('error')).toBe('연결 오류');
  });

  it('labels the reachability fallbacks', () => {
    expect(hostLedLabel('reachable')).toBe('서버 도달 가능 (세션 없음)');
    expect(hostLedLabel('idle')).toBe('연결 안 됨');
  });

  it('names the probe failure code except the generic ok/error', () => {
    expect(hostLedLabel('unreachable', { alive: false, code: 'refused' })).toBe('서버 도달 불가 · refused');
    expect(hostLedLabel('unreachable', { alive: false, code: 'ok' })).toBe('서버 도달 불가');
    expect(hostLedLabel('unreachable', { alive: false, code: 'error' })).toBe('서버 도달 불가');
    expect(hostLedLabel('unreachable')).toBe('서버 도달 불가');
  });
});
