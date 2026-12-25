import { describe, expect, it } from 'vitest';
import { attachInput, findAttachHost, findHostByAddress, openHostFromSearch, parseAttachRequest, parseOpenHostRequest, WORKBENCH_ATTACH_TYPE, WORKBENCH_OPEN_HOST_TYPE } from '../workbench-attach.js';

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

  it('reads the address from a standalone window link, with the same rule', () => {
    expect(openHostFromSearch('?standalone=1&host=192.168.1.60')).toBe('192.168.1.60');
    for (const search of ['', '?standalone=1', '?host=', '?host=-oProxyCommand%3Dx', '?host=h%3Bid']) expect(openHostFromSearch(search), search).toBeNull();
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

describe('Workbench open-host request', () => {
  it('takes only an address, only from the same origin', () => {
    const ok = { type: WORKBENCH_OPEN_HOST_TYPE, address: '192.168.1.60' };
    expect(parseOpenHostRequest(message(ok), ORIGIN)).toBe('192.168.1.60');
    expect(parseOpenHostRequest(message(ok, 'https://evil.example'), ORIGIN)).toBeNull();
    expect(parseOpenHostRequest(message(ok), '')).toBeNull();
    expect(parseOpenHostRequest(message({ ...ok, type: WORKBENCH_ATTACH_TYPE }), ORIGIN)).toBeNull();
    for (const address of ['', '-oProxyCommand=x', 'h;id', 'u@h', 'h\rid', 5, null]) {
      expect(parseOpenHostRequest(message({ ...ok, address }), ORIGIN), String(address)).toBeNull();
    }
    expect(parseAttachRequest(message(ok), ORIGIN)).toBeNull();
  });

  it('finds the saved host by address, preferring the account used last', () => {
    const hosts = [{ id: 'rdp', hostname: '10.0.0.1', protocol: 'rdp' }, { id: 'a', hostname: '10.0.0.1', protocol: 'ssh' }, { id: 'b', hostname: '10.0.0.1', protocol: 'ssh' }, { id: 'c', hostname: 'NAS.local', protocol: 'ssh' }];
    expect(findHostByAddress(hosts, '10.0.0.1')?.id).toBe('a');
    expect(findHostByAddress(hosts, '10.0.0.1', ['rdp', 'c', 'b', 'a'])?.id).toBe('b');
    expect(findHostByAddress(hosts, 'nas.local')?.id).toBe('c');
    expect(findHostByAddress(hosts, '10.0.0.2')).toBeNull();
  });
});
