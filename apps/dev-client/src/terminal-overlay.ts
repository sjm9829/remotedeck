// Terminal connection overlay model (DOM-free): what the translucent overlay on
// the terminal area should show for a given SSH UI state. `attached`, `ready`,
// `idle` and `trust` show nothing — trust has its own banner, attached terminals
// must stay untouched.

export type SshUiState = 'idle' | 'connecting' | 'trust' | 'ready' | 'attached' | 'reconnecting' | 'disconnected' | 'ended' | 'error';

/** Labels of the manual (re)connect action per state; App's reconnectLabel uses the same values. */
export const RECONNECT_LABELS: Record<'reconnecting' | 'disconnected' | 'ended' | 'error', string> = {
  reconnecting: '지금 다시 연결',
  disconnected: '다시 연결',
  ended: '새 세션 시작',
  error: '다시 시도',
};

export interface TerminalOverlay {
  tone: 'progress' | 'warn' | 'error';
  title: string;
  detail: string;
  action: string | null;
}

export function terminalOverlay(state: SshUiState, statusText: string): TerminalOverlay | null {
  if (state === 'connecting') return { tone: 'progress', title: '연결 중…', detail: statusText, action: null };
  if (state === 'reconnecting') return { tone: 'progress', title: '다시 연결하는 중…', detail: '', action: RECONNECT_LABELS.reconnecting };
  if (state === 'disconnected') return { tone: 'warn', title: '연결이 끊겼습니다', detail: '', action: RECONNECT_LABELS.disconnected };
  if (state === 'ended') return { tone: 'warn', title: '세션이 끝났습니다', detail: '', action: RECONNECT_LABELS.ended };
  if (state === 'error') return { tone: 'error', title: '연결하지 못했습니다', detail: statusText, action: RECONNECT_LABELS.error };
  return null;
}
