import { describe, expect, it } from 'vitest';
import {
  PRIMARY_PANE_ID,
  applyLayoutPreset,
  collectLeaves,
  computePaneRects,
  createSinglePaneTree,
  maxPaneSeq,
  sanitizePaneNode,
  setPaneHost,
  splitPane,
} from '../pane-tree.js';
import { loadPaneState, savePaneState } from '../pane-persistence.js';

function makeIdGen(start = 2) {
  let n = start;
  return () => {
    const cur = n++;
    return { paneId: `pane-${cur}`, splitId: `split-${cur}` };
  };
}

describe('N-pane Phase 2 & 3 helpers', () => {
  it('switches a leaf host without disturbing sibling leaves', () => {
    const tree = splitPane(createSinglePaneTree('h1'), PRIMARY_PANE_ID, 'horizontal', 'pane-2', 'h1', 'split-2');
    const switched = setPaneHost(tree, 'pane-2', 'h2');
    expect(collectLeaves(switched)).toEqual([
      { kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: 'h1' },
      { kind: 'leaf', paneId: 'pane-2', hostId: 'h2' },
    ]);
    expect(setPaneHost(switched, 'pane-2', 'h2')).toBe(switched);
    expect(setPaneHost(switched, 'missing', 'h3')).toBe(switched);
  });

  it('applies columns2 and grid2x2 presets while reusing existing secondary panes', () => {
    const start = splitPane(createSinglePaneTree('h1'), PRIMARY_PANE_ID, 'horizontal', 'pane-2', 'h2', 'split-2');
    const grid = applyLayoutPreset(start, 'grid2x2', 'h1', makeIdGen(3));
    const leaves = collectLeaves(grid);
    expect(leaves).toHaveLength(4);
    expect(leaves.map((l) => l.paneId)).toContain(PRIMARY_PANE_ID);
    expect(leaves.find((l) => l.paneId === 'pane-2')?.hostId).toBe('h2');
    const rects = computePaneRects(grid);
    for (const rect of rects.values()) {
      expect(rect.w).toBeCloseTo(0.5);
      expect(rect.h).toBeCloseTo(0.5);
    }

    const backToTwo = applyLayoutPreset(grid, 'columns2', 'h1', makeIdGen(10));
    expect(collectLeaves(backToTwo)).toHaveLength(2);
    expect(collectLeaves(backToTwo)[1].paneId).toBe('pane-2');

    const single = applyLayoutPreset(grid, 'single', 'h1', makeIdGen(20));
    expect(collectLeaves(single)).toEqual([{ kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: 'h1' }]);
  });

  it('sanitizes persisted pane trees and tracks max sequence ids', () => {
    const tree = applyLayoutPreset(createSinglePaneTree('h1'), 'grid2x2', 'h1', makeIdGen(2));
    expect(maxPaneSeq(tree)).toBeGreaterThanOrEqual(5);
    const clean = sanitizePaneNode(JSON.parse(JSON.stringify(tree)));
    expect(clean).toEqual(tree);
    expect(sanitizePaneNode({ kind: 'leaf', paneId: 'not-primary', hostId: 'h1' })).toBeUndefined();
    expect(sanitizePaneNode('invalid')).toBeUndefined();
  });

  it('persists and restores paneTree through sessionStorage', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    });
    try {
      const tree = applyLayoutPreset(createSinglePaneTree('h1'), 'columns2', 'h1', makeIdGen(2));
      savePaneState('tab-p3', { paneTree: tree });
      const loaded = loadPaneState('tab-p3');
      expect(loaded.paneTree).toEqual(tree);
    } finally {
      Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });
});
