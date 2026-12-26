import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SNIPPETS, SNIPPETS_STORAGE_KEY, filterSnippets, formatSnippetInput, loadSnippets, normalizeSnippetDraft, saveSnippets, type CommandSnippet } from '../snippets.js';

// Provide a minimal localStorage shim; the vitest node environment lacks one.
const store = new Map<string, string>();
const localStorageShim = {
  getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageShim, configurable: true });
});

describe('filterSnippets', () => {
  const items: CommandSnippet[] = [
    { id: 'a', name: 'Docker 컨테이너 목록', command: 'docker ps', tags: ['docker'], autoRun: true, createdAt: 1 },
    { id: 'b', name: '디스크 사용량', command: 'df -h', tags: ['system'], autoRun: false, createdAt: 2 },
    { id: 'c', name: '열린 포트 확인', command: 'ss -tulpn', tags: ['network'], autoRun: true, createdAt: 3 },
  ];

  it('returns everything for a blank query, keeping the original order', () => {
    expect(filterSnippets(items, '')).toEqual(items);
    expect(filterSnippets(items, '   ')).toEqual(items);
  });

  it('matches names case-insensitively', () => {
    expect(filterSnippets(items, 'DOCKER 컨테이너').map((snippet) => snippet.id)).toEqual(['a']);
    expect(filterSnippets(items, '포트').map((snippet) => snippet.id)).toEqual(['c']);
  });

  it('matches the command text case-insensitively', () => {
    expect(filterSnippets(items, 'DF -H').map((snippet) => snippet.id)).toEqual(['b']);
  });

  it('matches tags case-insensitively', () => {
    expect(filterSnippets(items, 'Network').map((snippet) => snippet.id)).toEqual(['c']);
  });

  it('returns nothing when no field matches', () => {
    expect(filterSnippets(items, '존재하지않는검색어')).toEqual([]);
  });
});

describe('formatSnippetInput', () => {
  it('ends in exactly one newline with autoRun, never a duplicate', () => {
    expect(formatSnippetInput({ command: 'df -h', autoRun: true })).toBe('df -h\n');
    expect(formatSnippetInput({ command: 'df -h\n', autoRun: true })).toBe('df -h\n');
    expect(formatSnippetInput({ command: 'df -h\n\n\n', autoRun: true })).toBe('df -h\n');
    expect(formatSnippetInput({ command: 'df -h\r\n', autoRun: true })).toBe('df -h\n');
  });

  it('strips trailing newlines with autoRun off, so the shell never executes', () => {
    expect(formatSnippetInput({ command: 'docker ps', autoRun: false })).toBe('docker ps');
    expect(formatSnippetInput({ command: 'docker ps\n', autoRun: false })).toBe('docker ps');
    expect(formatSnippetInput({ command: 'docker ps\r\n', autoRun: false })).toBe('docker ps');
  });
});

describe('normalizeSnippetDraft', () => {
  it('rejects an empty name', () => {
    expect(normalizeSnippetDraft({ name: '   ', command: 'df -h', tags: '', autoRun: false }))
      .toEqual({ ok: false, reason: '스니펫 이름을 입력해 주세요.' });
  });

  it('rejects an empty command', () => {
    expect(normalizeSnippetDraft({ name: '디스크', command: '', tags: '', autoRun: false }))
      .toEqual({ ok: false, reason: '명령어를 입력해 주세요.' });
  });

  it('trims fields, parses tags, and drops empty and duplicate tags', () => {
    expect(normalizeSnippetDraft({ name: ' Docker 확인 ', command: ' docker ps ', tags: ' docker , system , , system ', autoRun: true }))
      .toEqual({ ok: true, value: { name: 'Docker 확인', command: 'docker ps', tags: ['docker', 'system'], autoRun: true } });
  });

  it('keeps casing as typed while deduping exact duplicates only', () => {
    expect(normalizeSnippetDraft({ name: 'x', command: 'ls', tags: 'Docker,docker', autoRun: false }).ok)
      .toBe(true);
    expect(normalizeSnippetDraft({ name: 'x', command: 'ls', tags: 'Docker,docker', autoRun: false }))
      .toEqual({ ok: true, value: { name: 'x', command: 'ls', tags: ['Docker', 'docker'], autoRun: false } });
  });
});

describe('loadSnippets / saveSnippets', () => {
  it('returns the defaults when nothing has been saved yet', () => {
    const loaded = loadSnippets();
    expect(loaded).toEqual(DEFAULT_SNIPPETS.map((snippet) => ({ ...snippet, tags: [...snippet.tags] })));
    // A copy: mutating the result must not touch the defaults.
    loaded[0].name = 'changed';
    expect(DEFAULT_SNIPPETS[0].name).not.toBe('changed');
  });

  it('keeps an explicitly saved empty array instead of reviving defaults', () => {
    saveSnippets([]);
    expect(loadSnippets()).toEqual([]);
  });

  it('round-trips saved snippets', () => {
    const items: CommandSnippet[] = [{ id: 'x', name: '업타임', command: 'uptime', tags: ['system'], autoRun: false, createdAt: 42 }];
    saveSnippets(items);
    expect(loadSnippets()).toEqual(items);
    expect(store.get(SNIPPETS_STORAGE_KEY)).toContain('업타임');
  });

  it('falls back to the defaults on malformed JSON or non-array payloads', () => {
    store.set(SNIPPETS_STORAGE_KEY, 'not json');
    expect(loadSnippets()).toEqual(DEFAULT_SNIPPETS.map((snippet) => ({ ...snippet, tags: [...snippet.tags] })));
    store.set(SNIPPETS_STORAGE_KEY, JSON.stringify({ nope: true }));
    expect(loadSnippets()).toEqual(DEFAULT_SNIPPETS.map((snippet) => ({ ...snippet, tags: [...snippet.tags] })));
  });
});
