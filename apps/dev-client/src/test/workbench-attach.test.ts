import { describe, expect, it } from 'vitest';
import { attachInput, findAttachHost, parseAttachRequest, WORKBENCH_ATTACH_TYPE } from '../workbench-attach.js';

const ORIGIN = 'https://workbench.example';
const message = (data: unknown, origin = ORIGIN) => ({ origin, data });

describe('Workbench attach request', () => {
  it('accepts a Workbench tmux session on a named host from the same origin', () => {
    const request = parseAttachRequest(message({ type: WORKBENCH_ATTACH_TYPE, session: 'wb-claude-e975ad91-3a5', host: 'sjm9829@192.168.1.80' }), ORIGIN);
    expect(request).toEqual({ session: 'wb-claude-e975ad91-3a5', user: 'sjm9829', hostname: '192.168.1.80' });
    expect(attachInput(request!)).toBe('tmux attach -t wb-claude-e975ad91-3a5\r');
  });

  it('refuses another origin, another message type, and anything but a Workbench session name', () => {
    const ok = { type: WORKBENCH_ATTACH_TYPE, session: 'wb-codex-abc', host: 'u@h' };
    expect(parseAttachRequest(message(ok), ORIGIN)).not.toBeNull();
    expect(parseAttachRequest(message(ok, 'https://evil.example'), ORIGIN)).toBeNull();
    expect(parseAttachRequest(message(ok), '')).toBeNull();
    expect(parseAttachRequest(message({ ...ok, type: 'other' }), ORIGIN)).toBeNull();
    for (const session of ['wb-claude-x; rm -rf ~', 'wb-claude-x\rwhoami', 'main', 'wb-other-abc', 'wb-claude-1234567890123', 'wb-claude-']) {
      expect(parseAttachRequest(message({ ...ok, session }), ORIGIN), session).toBeNull();
    }
    for (const host of ['h', '@h', 'u@', 'u@h;x', 'u h@h', 123]) {
      expect(parseAttachRequest(message({ ...ok, host }), ORIGIN), String(host)).toBeNull();
    }
    expect(parseAttachRequest(message(null), ORIGIN)).toBeNull();
    expect(parseAttachRequest(message('wb-claude-abc'), ORIGIN)).toBeNull();
  });

  it('finds the saved host by address and user', () => {
    const hosts = [
      { id: 'a', hostname: '192.168.1.80', username: 'root' },
      { id: 'b', hostname: '192.168.1.80', username: 'sjm9829' },
    ];
    expect(findAttachHost(hosts, { session: 'wb-cmd-x', user: 'sjm9829', hostname: '192.168.1.80' })?.id).toBe('b');
    expect(findAttachHost(hosts, { session: 'wb-cmd-x', user: 'sjm9829', hostname: '192.168.1.81' })).toBeNull();
  });
});
