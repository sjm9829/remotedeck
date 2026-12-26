import { beforeEach, describe, expect, it } from 'vitest';
import {
  LAYOUT_PRESETS_STORAGE_KEY,
  createSavedLayoutPreset,
  instantiateSavedPreset,
  loadLayoutPresets,
  normalizePresetName,
  saveLayoutPresets,
  type SavedLayoutPreset,
} from '../layout-presets.js';
import { PRIMARY_PANE_ID, type PaneLeaf, type PaneNode, type PaneSplit, type SplitDirection } from '../pane-tree.js';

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

function leaf(paneId: string, hostId: string): PaneLeaf {
  return { kind: 'leaf', paneId, hostId };
}

function split(id: string, dir: SplitDirection, ratio: number, a: PaneNode, b: PaneNode): PaneSplit {
  return { kind: 'split', id, dir, ratio, a, b };
}

function makeNextIds(): () => { paneId: string; splitId: string } {
  let n = 10;
  return () => {
    const seq = ++n;
    return { paneId: `pane-${seq}`, splitId: `split-${seq}` };
  };
}

describe('normalizePresetName', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizePresetName('  API + DB  ')).toEqual({ ok: true, value: 'API + DB' });
  });

  it('rejects blank names', () => {
    expect(normalizePresetName('   ').ok).toBe(false);
    expect(normalizePresetName('').ok).toBe(false);
  });

  it('rejects names longer than 60 characters', () => {
    expect(normalizePresetName('a'.repeat(60)).ok).toBe(true);
    expect(normalizePresetName('a'.repeat(61)).ok).toBe(false);
  });
});

describe('createSavedLayoutPreset', () => {
  it('clones the tree so later edits cannot leak into the preset', () => {
    const tree = split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2'));
    const preset = createSavedLayoutPreset('내 레이아웃', tree, 'p1', 1234);
    tree.ratio = 0.9;
    (tree.a as PaneLeaf).hostId = 'h9';
    expect(preset.tree).toEqual(split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2')));
    expect(preset.tree).not.toBe(tree);
    expect(preset).toEqual({ id: 'p1', name: '내 레이아웃', tree: split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2')), createdAt: 1234 });
  });

  it('trims the name', () => {
    const preset = createSavedLayoutPreset('  좌우  ' , split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2')), 'p1');
    expect(preset.name).toBe('좌우');
  });
});

describe('loadLayoutPresets / saveLayoutPresets', () => {
  it('round-trips saved presets through localStorage', () => {
    const tree = split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2'));
    const presets: SavedLayoutPreset[] = [createSavedLayoutPreset('좌우', tree, 'p1', 42)];
    saveLayoutPresets(presets);
    expect(loadLayoutPresets()).toEqual(presets);
  });

  it('returns [] when storage is empty, corrupt, or not an array', () => {
    expect(loadLayoutPresets()).toEqual([]);
    store.set(LAYOUT_PRESETS_STORAGE_KEY, '{not json');
    expect(loadLayoutPresets()).toEqual([]);
    store.set(LAYOUT_PRESETS_STORAGE_KEY, '{"nope":1}');
    expect(loadLayoutPresets()).toEqual([]);
  });

  it('drops malformed entries but keeps valid ones', () => {
    const good = createSavedLayoutPreset('좋음', split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'h1'), leaf('pane-2', 'h2')), 'p1', 7);
    const bad = [
      { id: 'x', name: '', tree: good.tree, createdAt: 1 },
      { id: 'y', name: '이름만', createdAt: 2 },
      { id: 'z', name: '프라이머리 누락', tree: { kind: 'leaf', paneId: 'pane-2', hostId: 'h2' }, createdAt: 3 },
      { id: 'w', name: '나쁜 트리', tree: { kind: 'split' }, createdAt: 4 },
      null,
    ];
    store.set(LAYOUT_PRESETS_STORAGE_KEY, JSON.stringify([bad[0], good, ...bad.slice(1)]));
    expect(loadLayoutPresets()).toEqual([good]);
  });
});

describe('instantiateSavedPreset', () => {
  const validHosts = new Set(['hostA', 'hostB', 'hostC']);
  const savedTree = split('s1', 'vertical', 0.6,
    leaf(PRIMARY_PANE_ID, 'hostA'),
    split('s2', 'horizontal', 0.3, leaf('saved-p2', 'hostB'), leaf('saved-p3', 'hostC')));
  const current = split('cur-1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'hostA'), leaf('pane-2', 'hostB'));

  it('rebuilds the saved topology with fresh split ids and preserved ratios', () => {
    const result = instantiateSavedPreset(current, savedTree, 'hostA', validHosts, makeNextIds());
    expect(result).toEqual({
      kind: 'split',
      id: 'split-11',
      dir: 'vertical',
      ratio: 0.6,
      a: leaf(PRIMARY_PANE_ID, 'hostA'),
      b: {
        kind: 'split',
        id: 'split-12',
        dir: 'horizontal',
        ratio: 0.3,
        a: leaf('pane-2', 'hostB'),
        b: leaf('pane-13', 'hostC'),
      },
    });
  });

  it('keeps the primary leaf on the tab primary host and never reuses saved pane ids', () => {
    const result = instantiateSavedPreset(current, savedTree, 'hostA', validHosts, makeNextIds());
    const paneIds = collectPaneIds(result);
    expect(paneIds).toContain(PRIMARY_PANE_ID);
    expect(paneIds).not.toContain('saved-p2');
    expect(paneIds).not.toContain('saved-p3');
    const primary = findLeaf(result, PRIMARY_PANE_ID);
    expect(primary).toEqual(leaf(PRIMARY_PANE_ID, 'hostA'));
  });

  it('falls back to the primary host for unknown saved hostIds', () => {
    const ghost = split('g1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'hostZ'), leaf('g2', 'ghost'));
    const result = instantiateSavedPreset(current, ghost, 'hostA', validHosts, makeNextIds());
    expect(findLeaf(result, PRIMARY_PANE_ID)).toEqual(leaf(PRIMARY_PANE_ID, 'hostA'));
    expect(findLeaf(result, 'pane-12')).toEqual(leaf('pane-12', 'hostA'));
  });

  it('reuses a live secondary pane when its host matches, so the session survives', () => {
    const saved = split('s1', 'horizontal', 0.5, leaf(PRIMARY_PANE_ID, 'hostA'), leaf('saved-1', 'hostB'));
    const result = instantiateSavedPreset(current, saved, 'hostA', validHosts, makeNextIds());
    expect(result).toEqual({
      kind: 'split',
      id: 'split-11',
      dir: 'horizontal',
      ratio: 0.5,
      a: leaf(PRIMARY_PANE_ID, 'hostA'),
      b: leaf('pane-2', 'hostB'),
    });
  });

  it('reuses each pooled pane at most once and allocates fresh ids for the rest', () => {
    const three = split('cur-1', 'vertical', 0.4,
      leaf(PRIMARY_PANE_ID, 'hostA'),
      split('cur-2', 'horizontal', 0.5, leaf('pane-2', 'hostB'), leaf('pane-3', 'hostC')));
    const saved = split('s1', 'horizontal', 0.7, leaf(PRIMARY_PANE_ID, 'hostA'), split('s2', 'vertical', 0.5, leaf('a', 'hostC'), leaf('b', 'hostC')));
    const result = instantiateSavedPreset(three, saved, 'hostA', validHosts, makeNextIds());
    const paneIds = collectPaneIds(result);
    expect(paneIds).toContain('pane-3');
    expect(paneIds.filter((id) => id === 'pane-3')).toHaveLength(1);
    expect(new Set(paneIds).size).toBe(paneIds.length);
  });

  it('is idempotent when applied twice in a row', () => {
    const first = instantiateSavedPreset(current, savedTree, 'hostA', validHosts, makeNextIds());
    const second = instantiateSavedPreset(first, savedTree, 'hostA', validHosts, makeNextIds());
    expect(collectPaneIds(second)).toEqual(collectPaneIds(first));
  });
});

function collectPaneIds(node: PaneNode): string[] {
  if (node.kind === 'leaf') return [node.paneId];
  return [...collectPaneIds(node.a), ...collectPaneIds(node.b)];
}

function findLeaf(node: PaneNode, paneId: string): PaneLeaf | undefined {
  if (node.kind === 'leaf') return node.paneId === paneId ? node : undefined;
  return findLeaf(node.a, paneId) ?? findLeaf(node.b, paneId);
}
