// Host-deletion confirmation copy (DOM-free, unit-tested).

import { describeError } from './error-text.js';

/** Warning line for the delete confirmation. It names the side effects so the
 *  destructive step is explicit: live sessions are closed and stored session
 *  history is removed, while the credential record is kept. */
export function hostDeleteNote(tabCount: number): string {
  const sessions = tabCount > 0
    ? `열린 탭 ${tabCount}개와 이 호스트의 살아 있는 SSH·SFTP 세션을 먼저 닫고 삭제합니다.`
    : '살아 있는 SSH·SFTP 세션이 있으면 함께 닫고 삭제합니다.';
  return `${sessions} 저장된 접속·세션 기록도 함께 삭제됩니다. 자격 증명은 삭제되지 않습니다.`;
}

/** Short failure line for the host form. describeError keeps the HTTP status
 *  (e.g. "(409)") visible so the operator can still see what the server said. */
export function hostDeleteFailure(error: unknown): string {
  return `호스트를 삭제하지 못했습니다 · ${describeError(error)}`;
}
