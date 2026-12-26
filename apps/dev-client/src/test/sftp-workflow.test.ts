import { describe, expect, it } from 'vitest';
import { cdCommandForSftpPath, sftpBreadcrumbs, shellQuotePath } from '../sftp-path.js';
import { filterEntries, type SftpEntry } from '../sftp-list.js';
import { contextMenuItems } from '../sftp-context-menu.js';

const ids = (state: Parameters<typeof contextMenuItems>[0]) => contextMenuItems(state).map((item) => item.id);

describe('sftpBreadcrumbs', () => {
  it('always starts with the root crumb', () => {
    expect(sftpBreadcrumbs('')).toEqual([{ label: '/', path: '' }]);
    expect(sftpBreadcrumbs('/')).toEqual([{ label: '/', path: '' }]);
  });
  it('builds one crumb per segment with cumulative relative paths', () => {
    expect(sftpBreadcrumbs('home/sjm9829/workspace')).toEqual([
      { label: '/', path: '' },
      { label: 'home', path: 'home' },
      { label: 'sjm9829', path: 'home/sjm9829' },
      { label: 'workspace', path: 'home/sjm9829/workspace' },
    ]);
  });
  it('trims leading, trailing, and duplicated separators', () => {
    expect(sftpBreadcrumbs('/home//user/')).toEqual([
      { label: '/', path: '' },
      { label: 'home', path: 'home' },
      { label: 'user', path: 'home/user' },
    ]);
  });
});

describe('shellQuotePath & cdCommandForSftpPath', () => {
  it('quotes the root as a single absolute slash', () => {
    expect(shellQuotePath('')).toBe(`'/'`);
    expect(cdCommandForSftpPath('')).toBe(`cd '/'`);
  });
  it('turns relative paths into absolute quoted paths, spaces included', () => {
    expect(shellQuotePath('home/user/my dir')).toBe(`'/home/user/my dir'`);
    expect(cdCommandForSftpPath('home/user')).toBe(`cd '/home/user'`);
  });
  it('escapes single quotes POSIX-style', () => {
    expect(shellQuotePath(`home/it's`)).toBe(`'/home/it'\\''s'`);
    expect(cdCommandForSftpPath(`it's here`)).toBe(`cd '/it'\\''s here'`);
  });
});

describe('filterEntries', () => {
  const entries: SftpEntry[] = [
    { name: '.gitignore', type: 'file' },
    { name: '.ssh', type: 'directory' },
    { name: 'README.md', type: 'file' },
    { name: 'notes', type: 'directory' },
  ];
  it('drops dot entries only while showHidden is false', () => {
    expect(filterEntries(entries, { query: '', showHidden: true }).map((entry) => entry.name)).toEqual(['.gitignore', '.ssh', 'README.md', 'notes']);
    expect(filterEntries(entries, { query: '', showHidden: false }).map((entry) => entry.name)).toEqual(['README.md', 'notes']);
  });
  it('filters case-insensitively on the trimmed query', () => {
    expect(filterEntries(entries, { query: '  READ  ', showHidden: true }).map((entry) => entry.name)).toEqual(['README.md']);
    expect(filterEntries(entries, { query: 'SS', showHidden: false }).map((entry) => entry.name)).toEqual([]);
  });
});

describe('contextMenuItems terminal and copy actions', () => {
  it('offers copy-path for a single file without cd-here', () => {
    const state = { entry: { name: 'f', type: 'file' }, selectionCount: 1, dual: false };
    expect(ids(state)).toContain('copy-path');
    expect(ids(state)).not.toContain('cd-here');
    expect(contextMenuItems(state).at(-1)?.id).toBe('delete');
  });
  it('offers cd-here and copy-path for a single directory, after rename and before delete', () => {
    const items = contextMenuItems({ entry: { name: 'd', type: 'directory' }, selectionCount: 1, dual: false });
    const at = (id: string) => items.findIndex((item) => item.id === id);
    expect(ids({ entry: { name: 'd', type: 'directory' }, selectionCount: 1, dual: false })).toContain('cd-here');
    expect(items.map((item) => item.label)).toContain('터미널에서 열기');
    expect(at('rename')).toBeLessThan(at('cd-here'));
    expect(at('cd-here')).toBeLessThan(at('copy-path'));
    expect(at('copy-path')).toBeLessThan(at('delete'));
    expect(items.at(-1)?.id).toBe('delete');
  });
  it('omits both actions for a multi-selection', () => {
    const state = { entry: { name: 'f', type: 'file' }, selectionCount: 3, dual: false };
    expect(ids(state)).not.toContain('copy-path');
    expect(ids(state)).not.toContain('cd-here');
    expect(contextMenuItems(state).at(-1)?.id).toBe('delete');
  });
  it('always ends with delete across menu layouts', () => {
    const states = [
      { entry: { name: 'd', type: 'directory' }, selectionCount: 1, dual: false },
      { entry: { name: 'd', type: 'directory' }, selectionCount: 1, dual: true },
      { entry: { name: 'f', type: 'file' }, selectionCount: 1, dual: true },
      { entry: { name: 'f', type: 'file' }, selectionCount: 4, dual: false },
    ] as const;
    for (const state of states) expect(contextMenuItems(state).at(-1)?.id).toBe('delete');
  });
});
