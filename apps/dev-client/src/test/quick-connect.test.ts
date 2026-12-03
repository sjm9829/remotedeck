import { describe, it, expect } from 'vitest';
import type { Host } from '@remotedeck/types';
import { isQuickConnectShortcut, prefersCommandKey, quickConnectKeyHint, rankQuickConnect } from '../quick-connect.js';

function host(overrides: Partial<Host> & Pick<Host, 'id' | 'name'>): Host {
  return {
    hostname: 'example.test', port: 22, username: 'op', hostKeyFingerprint: null,
    protocol: 'ssh', options: {},
    hostKeyTrusted: true, credentialId: null, tags: [], createdAt: '', updatedAt: '',
    ...overrides,
  };
}

const isArchived = (item: Pick<Host, 'tags'>) => item.tags.some((tag) => tag.toLocaleLowerCase() === 'archived');

describe('rankQuickConnect', () => {
  const hosts = [
    host({ id: '1', name: 'k6', hostname: 'k6.internal', tags: ['web', 'compute'] }),
    host({ id: '2', name: 'k6-worker', hostname: 'worker.internal' }),
    host({ id: '3', name: 'nas', username: 'admin', tags: ['folder:storage'] }),
  ];

  it('requires every token to match some field (AND)', () => {
    const ranked = rankQuickConnect(hosts, 'k6 web', {}, { isArchived });
    expect(ranked.map((item) => item.id)).toEqual(['1']);
  });

  it('matches tokens across different fields', () => {
    const ranked = rankQuickConnect(hosts, 'nas storage', {}, { isArchived });
    expect(ranked.map((item) => item.id)).toEqual(['3']);
  });

  it('matches the folder name', () => {
    expect(rankQuickConnect(hosts, 'storage', {}, { isArchived }).map((item) => item.id)).toEqual(['3']);
    expect(rankQuickConnect(hosts, 'folder', {}, { isArchived })).toEqual([]);
  });

  it('matches user@host:port', () => {
    expect(rankQuickConnect(hosts, 'op@k6.internal:22', {}, { isArchived }).map((item) => item.id)).toEqual(['1']);
    expect(rankQuickConnect(hosts, 'op@', {}, { isArchived }).map((item) => item.id)).toEqual(['1', '2']);
    expect(rankQuickConnect(hosts, 'admin@', {}, { isArchived }).map((item) => item.id)).toEqual(['3']);
  });

  it('is case-insensitive', () => {
    expect(rankQuickConnect(hosts, 'K6 INTERNAL', {}, { isArchived })).toHaveLength(2);
  });

  it('empty query: most recent first, then name order, archived excluded', () => {
    const a = host({ id: 'a', name: 'a' });
    const b = host({ id: 'b', name: 'b' });
    const c = host({ id: 'c', name: 'c' });
    const archived = host({ id: 'z', name: 'z', tags: ['archived'] });
    const ranked = rankQuickConnect([c, archived, b, a], '', { c: 10, b: 500 }, { isArchived });
    expect(ranked.map((item) => item.id)).toEqual(['b', 'c', 'a']);
  });

  it('query: archived hosts match but rank last', () => {
    const kept = host({ id: 'k', name: 'web' });
    const archived = host({ id: 'z', name: 'web', tags: ['archived'] });
    const ranked = rankQuickConnect([archived, kept], 'web', { z: 999 }, { isArchived });
    expect(ranked.map((item) => item.id)).toEqual(['k', 'z']);
  });

  it('name prefix beats name substring beats other fields', () => {
    const prefix = host({ id: 'p', name: 'web' });
    const substring = host({ id: 's', name: 'myweb' });
    const other = host({ id: 'o', name: 'alpha', hostname: 'web.internal' });
    const ranked = rankQuickConnect([other, substring, prefix], 'web', {});
    expect(ranked.map((item) => item.id)).toEqual(['p', 's', 'o']);
  });

  it('same score: most recent first, then name order', () => {
    const a = host({ id: 'a', name: 'web-a' });
    const b = host({ id: 'b', name: 'web-b' });
    expect(rankQuickConnect([a, b], 'web', { a: 5, b: 9 }).map((item) => item.id)).toEqual(['b', 'a']);
    expect(rankQuickConnect([b, a], 'web', {}).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('applies the limit (default 50)', () => {
    const many = Array.from({ length: 60 }, (_, index) => host({ id: `h${index}`, name: `host${index}` }));
    expect(rankQuickConnect(many, 'host', {})).toHaveLength(50);
    expect(rankQuickConnect(many, 'host', {}, { limit: 3 })).toHaveLength(3);
  });
});

describe('isQuickConnectShortcut', () => {
  const key = (overrides: Partial<Parameters<typeof isQuickConnectShortcut>[0]>): Parameters<typeof isQuickConnectShortcut>[0] =>
    ({ key: 'k', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...overrides });

  it('opens on Ctrl+K / ⌘K outside a terminal', () => {
    expect(isQuickConnectShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isQuickConnectShortcut(key({ metaKey: true }), false)).toBe(true);
  });

  it('does not open inside a terminal (shell kill-line) — but Shift does', () => {
    expect(isQuickConnectShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isQuickConnectShortcut(key({ metaKey: true }), true)).toBe(false);
    expect(isQuickConnectShortcut(key({ ctrlKey: true, shiftKey: true }), true)).toBe(true);
    expect(isQuickConnectShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(true);
  });

  it('needs the modifier and the K key', () => {
    expect(isQuickConnectShortcut(key({}), false)).toBe(false);
    expect(isQuickConnectShortcut(key({ ctrlKey: true, key: 'a' }), false)).toBe(false);
  });

  it('ignores Alt combos', () => {
    expect(isQuickConnectShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isQuickConnectShortcut(key({ ctrlKey: true, shiftKey: true, altKey: true }), true)).toBe(false);
  });

  it('accepts the uppercase key', () => {
    expect(isQuickConnectShortcut(key({ ctrlKey: true, key: 'K' }), false)).toBe(true);
  });
});

describe('shortcut hint', () => {
  it('detects Apple platforms from platform or userAgent (iPad reports MacIntel)', () => {
    expect(prefersCommandKey('MacIntel', undefined)).toBe(true);
    expect(prefersCommandKey('Win32', 'Mozilla/5.0 (Windows NT 10.0)')).toBe(false);
    expect(prefersCommandKey('MacIntel', 'Mozilla/5.0 (iPad; CPU)')).toBe(true);
    expect(prefersCommandKey('Linux armv8l', 'Mozilla/5.0 (iPhone; CPU)')).toBe(true);
    expect(prefersCommandKey(undefined, 'Mozilla/5.0 (X11; Linux)')).toBe(false);
  });

  it('formats the hint', () => {
    expect(quickConnectKeyHint(true)).toBe('⌘K');
    expect(quickConnectKeyHint(false)).toBe('Ctrl K');
  });
});
