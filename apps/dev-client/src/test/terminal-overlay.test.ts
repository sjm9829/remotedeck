import { describe, it, expect } from 'vitest';
import { RECONNECT_LABELS, terminalOverlay } from '../terminal-overlay.js';

describe('terminalOverlay', () => {
  it('shows nothing for attached, ready, idle and trust', () => {
    for (const state of ['attached', 'ready', 'idle', 'trust'] as const) {
      expect(terminalOverlay(state, '상태')).toBeNull();
    }
  });

  it('connecting: progress with the status text', () => {
    expect(terminalOverlay('connecting', 'SSH 연결 중…')).toEqual({
      tone: 'progress', title: '연결 중…', detail: 'SSH 연결 중…', action: null,
    });
  });

  it('reconnecting: progress with a manual reconnect action', () => {
    expect(terminalOverlay('reconnecting', '재연결 중… (2/5)')).toEqual({
      tone: 'progress', title: '다시 연결하는 중…', detail: '', action: RECONNECT_LABELS.reconnecting,
    });
  });

  it('disconnected and ended: warn with their actions', () => {
    expect(terminalOverlay('disconnected', 'SSH 연결이 끊어졌습니다')).toEqual({
      tone: 'warn', title: '연결이 끊겼습니다', detail: '', action: RECONNECT_LABELS.disconnected,
    });
    expect(terminalOverlay('ended', 'SSH 세션이 종료되었습니다')).toEqual({
      tone: 'warn', title: '세션이 끝났습니다', detail: '', action: RECONNECT_LABELS.ended,
    });
  });

  it('error: error tone with the status text as detail', () => {
    expect(terminalOverlay('error', 'SSH 오류 · timeout')).toEqual({
      tone: 'error', title: '연결하지 못했습니다', detail: 'SSH 오류 · timeout', action: RECONNECT_LABELS.error,
    });
  });

  it('keeps the reconnect labels App shows in its toolbar', () => {
    expect(RECONNECT_LABELS).toEqual({
      reconnecting: '지금 다시 연결', disconnected: '다시 연결', ended: '새 세션 시작', error: '다시 시도',
    });
  });
});
