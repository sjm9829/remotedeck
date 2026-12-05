import { describe, expect, it, vi } from 'vitest';
import { isSftpSessionGone, runWithSftpRecovery } from '../sftp-session-recovery.js';

describe('isSftpSessionGone', () => {
  it('recognizes only the stable session-gone codes', () => {
    expect(isSftpSessionGone({ code: 'session_closed' })).toBe(true);
    expect(isSftpSessionGone({ code: 'session_not_found' })).toBe(true);
    expect(isSftpSessionGone({ code: 'no_such_file' })).toBe(false);
    expect(isSftpSessionGone(null)).toBe(false);
    expect(isSftpSessionGone(new Error('plain'))).toBe(false);
  });
});

describe('runWithSftpRecovery', () => {
  it('reopens and retries once when the session is gone', async () => {
    const calls: string[] = [];
    const reopen = vi.fn(async () => 'new-id');
    const result = await runWithSftpRecovery('old-id', async (id) => {
      calls.push(id);
      if (id === 'old-id') throw Object.assign(new Error('gone'), { code: 'session_closed' });
      return `ok:${id}`;
    }, reopen);
    expect(result).toBe('ok:new-id');
    expect(calls).toEqual(['old-id', 'new-id']);
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it('does not retry unrelated failures', async () => {
    const reopen = vi.fn(async () => 'new-id');
    await expect(runWithSftpRecovery('old-id', async () => {
      throw Object.assign(new Error('denied'), { code: 'permission_denied' });
    }, reopen)).rejects.toThrow('denied');
    expect(reopen).not.toHaveBeenCalled();
  });

  it('propagates the original failure when the host key needs trust again', async () => {
    const reopen = vi.fn(async () => null);
    await expect(runWithSftpRecovery('old-id', async () => {
      throw Object.assign(new Error('gone'), { code: 'session_closed' });
    }, reopen)).rejects.toMatchObject({ code: 'session_closed' });
  });

  it('propagates a retry failure instead of looping', async () => {
    let attempts = 0;
    const reopen = vi.fn(async () => 'new-id');
    await expect(runWithSftpRecovery('old-id', async () => {
      attempts += 1;
      throw Object.assign(new Error('gone'), { code: 'session_closed' });
    }, reopen)).rejects.toMatchObject({ code: 'session_closed' });
    expect(attempts).toBe(2);
    expect(reopen).toHaveBeenCalledTimes(1);
  });
});
