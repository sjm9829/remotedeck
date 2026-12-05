// SFTP sessions are server-owned and can disappear while the terminal stays up:
// the server idle-closes them, and restart recovery can leave an old id unusable.
// When an operation reports a gone session, reopen one and retry it once so the
// file pane heals instead of surfacing "세션이 이미 종료되었습니다" until reload.

/** True for the stable server codes that mean the SFTP session is no longer usable. */
export function isSftpSessionGone(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'session_closed' || code === 'session_not_found';
}

/**
 * Run one SFTP operation, reopening the session once if it is gone.
 * `reopen` returns the replacement session id, or null when the host key must be
 * trusted again (the caller keeps the original error and the trust prompt).
 */
export async function runWithSftpRecovery<T>(
  id: string,
  action: (id: string) => Promise<T>,
  reopen: () => Promise<string | null>,
): Promise<T> {
  try {
    return await action(id);
  } catch (error) {
    if (!isSftpSessionGone(error)) throw error;
    const fresh = await reopen();
    if (fresh === null) throw error;
    return await action(fresh);
  }
}
