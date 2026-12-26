import { describe, expect, it } from 'vitest';
import {
  MAX_TERMINAL_PANES,
  PRIMARY_PANE_ID,
  collectLeaves,
  computePaneRects,
  countPanes,
  createSinglePaneTree,
  detectDropZone,
  movePaneToEdge,
  splitPaneAtEdge,
  swapPanes,
  type PaneNode,
  type PaneSplit,
} from '../pane-tree.js';

function leaf(paneId: string, hostId: string) {
  return { kind: 'leaf' as const, paneId, hostId };
}

describe('detectDropZone', () => {
  it('returns center inside the middle 50% box when allowed', () => {
    expect(detectDropZone(0.5, 0.5, true)).toBe('center');
    expect(detectDropZone(0.25, 0.25, true)).toBe('center');
    expect(detectDropZone(0.75, 0.75, true)).toBe('center');
    expect(detectDropZone(0.3, 0.7, true)).toBe('center');
  });

  it('falls back to the nearest edge outside the center box', () => {
    expect(detectDropZone(0.24, 0.5, true)).toBe('left');
    expect(detectDropZone(0.76, 0.5, true)).toBe('right');
    expect(detectDropZone(0.5, 0.24, true)).toBe('top');
    expect(detectDropZone(0.5, 0.76, true)).toBe('bottom');
  });

  it('never returns center when the drop does not allow it', () => {
    expect(detectDropZone(0.5, 0.5, false)).toBe('right');
    expect(detectDropZone(0.3, 0.7, false)).toBe('left');
  });

  it('clamps coordinates into the unit box', () => {
    expect(detectDropZone(-2, 0.5, true)).toBe('left');
    expect(detectDropZone(2, 0.5, true)).toBe('right');
    expect(detectDropZone(0.5, -2, true)).toBe('top');
    expect(detectDropZone(0.5, 2, true)).toBe('bottom');
  });
});

describe('swapPanes', () => {
  it('swaps the two leaves of a split in place, keeping the ratio', () => {
    const tree: PaneNode = {
      kind: 'split',
      id: 'split-1',
      dir: 'horizontal',
      ratio: 0.6,
      a: leaf(PRIMARY_PANE_ID, 'h1'),
      b: leaf('pane-2', 'h2'),
    };
    const swapped = swapPanes(tree, PRIMARY_PANE_ID, 'pane-2');
    expect(swapped).toEqual({
      kind: 'split',
      id: 'split-1',
      dir: 'horizontal',
      ratio: 0.6,
      a: leaf('pane-2', 'h2'),
      b: leaf(PRIMARY_PANE_ID, 'h1'),
    });
  });

  it('swaps leaves across nested splits while preserving every split node', () => {
    const tree: PaneNode = {
      kind: 'split',
      id: 's1',
      dir: 'vertical',
      ratio: 0.4,
      a: leaf(PRIMARY_PANE_ID, 'h1'),
      b: {
        kind: 'split',
        id: 's2',
        dir: 'horizontal',
        ratio: 0.7,
        a: leaf('pane-2', 'h2'),
        b: leaf('pane-3', 'h3'),
      },
    };
    const swapped = swapPanes(tree, 'pane-2', 'pane-3');
    expect(swapped).toEqual({
      kind: 'split',
      id: 's1',
      dir: 'vertical',
      ratio: 0.4,
      a: leaf(PRIMARY_PANE_ID, 'h1'),
      b: {
        kind: 'split',
        id: 's2',
        dir: 'horizontal',
        ratio: 0.7,
        a: leaf('pane-3', 'h3'),
        b: leaf('pane-2', 'h2'),
      },
    });
    expect(collectLeaves(swapped).map((l) => l.paneId)).toEqual([PRIMARY_PANE_ID, 'pane-3', 'pane-2']);
  });

  it('returns the same tree for a no-op swap', () => {
    const tree: PaneNode = {
      kind: 'split',
      id: 'split-1',
      dir: 'horizontal',
      ratio: 0.5,
      a: leaf(PRIMARY_PANE_ID, 'h1'),
      b: leaf('pane-2', 'h2'),
    };
    expect(swapPanes(tree, 'pane-2', 'pane-2')).toBe(tree);
    expect(swapPanes(tree, 'missing', 'pane-2')).toBe(tree);
    expect(swapPanes(tree, PRIMARY_PANE_ID, 'missing')).toBe(tree);
  });
});

describe('movePaneToEdge', () => {
  it('re-attaches the moved pane along the requested edge of the target', () => {
    const base = splitPaneAtEdge(createSinglePaneTree('h1'), PRIMARY_PANE_ID, 'right', 'pane-2', 'h2', 'split-1');

    const left = movePaneToEdge(base, 'pane-2', PRIMARY_PANE_ID, 'left', 'split-2');
    expect(collectLeaves(left)).toEqual([leaf('pane-2', 'h2'), leaf(PRIMARY_PANE_ID, 'h1')]);
    expect((left as PaneSplit).id).toBe('split-2');
    expect(computePaneRects(left).get('pane-2')).toMatchObject({ x: 0, w: 0.5 });

    const bottom = movePaneToEdge(base, 'pane-2', PRIMARY_PANE_ID, 'bottom', 'split-2');
    expect(computePaneRects(bottom).get('pane-2')).toMatchObject({ y: 0.5, x: 0, w: 1 });
  });

  it('keeps the moved pane alive: same paneId and hostId after the move', () => {
    const base = splitPaneAtEdge(createSinglePaneTree('h1'), PRIMARY_PANE_ID, 'right', 'pane-2', 'h2', 'split-1');
    const moved = movePaneToEdge(base, 'pane-2', PRIMARY_PANE_ID, 'left', 'split-2');
    expect(moved).toEqual({
      kind: 'split',
      id: 'split-2',
      dir: 'horizontal',
      ratio: 0.5,
      a: leaf('pane-2', 'h2'),
      b: leaf(PRIMARY_PANE_ID, 'h1'),
    });
  });

  it('moves a pane within an already full tree without losing or adding panes', () => {
    let tree: PaneNode = createSinglePaneTree('h1');
    for (let i = 2; i <= MAX_TERMINAL_PANES; i++) {
      tree = splitPaneAtEdge(tree, PRIMARY_PANE_ID, 'right', `pane-${i}`, 'h1', `split-${i}`);
    }
    expect(countPanes(tree)).toBe(MAX_TERMINAL_PANES);

    const moved = movePaneToEdge(tree, 'pane-2', 'pane-3', 'bottom', 'split-move');
    expect(countPanes(moved)).toBe(MAX_TERMINAL_PANES);
    expect(collectLeaves(moved).map((l) => l.paneId)).toContain('pane-2');
    const rects = computePaneRects(moved);
    expect(rects.get('pane-2')?.y ?? 0).toBeGreaterThan(rects.get('pane-3')?.y ?? 1);
  });

  it('returns the same tree for no-op moves', () => {
    const base = splitPaneAtEdge(createSinglePaneTree('h1'), PRIMARY_PANE_ID, 'right', 'pane-2', 'h2', 'split-1');
    const single = createSinglePaneTree('h1');
    expect(movePaneToEdge(base, 'pane-2', 'pane-2', 'left', 'split-2')).toBe(base);
    expect(movePaneToEdge(base, 'missing', PRIMARY_PANE_ID, 'left', 'split-2')).toBe(base);
    expect(movePaneToEdge(base, 'pane-2', 'missing', 'left', 'split-2')).toBe(base);
    expect(movePaneToEdge(single, PRIMARY_PANE_ID, PRIMARY_PANE_ID, 'left', 'split-2')).toBe(single);
  });
});
