// Pane tree: 순수 BSP 트리 엔진 단위 테스트 — DOM 없이 기하와 트리 조작만 검증한다.
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TERM_SPLIT_RATIO,
  MAX_TERMINAL_PANES,
  PRIMARY_PANE_ID,
  closePane,
  collectLeaves,
  computePaneRects,
  countPanes,
  createSinglePaneTree,
  findAdjacentPane,
  findPane,
  setSplitRatio,
  splitPane,
} from '../pane-tree.js';
import type { PaneNode } from '../pane-tree.js';

const H1 = 'host-1';
const H2 = 'host-2';

describe('createSinglePaneTree', () => {
  it('creates a single leaf spanning the surface', () => {
    const tree = createSinglePaneTree(H1);
    expect(tree).toEqual({ kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: H1 });
    expect(createSinglePaneTree(H1, 'custom')).toEqual({ kind: 'leaf', paneId: 'custom', hostId: H1 });
  });
});

describe('collectLeaves / countPanes / findPane', () => {
  it('traverses leaves left→right in depth-first order', () => {
    const tree = splitPane(
      splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1'),
      PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2',
    );
    // primary stays the a-side (top-left), p3 lands bottom-left, p2 on the right.
    expect(collectLeaves(tree).map((l) => l.paneId)).toEqual([PRIMARY_PANE_ID, 'p3', 'p2']);
    expect(countPanes(tree)).toBe(3);
  });

  it('finds a leaf by pane id and misses unknown ids', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(findPane(tree, 'p2')?.hostId).toBe(H2);
    expect(findPane(tree, 'nope')).toBeNull();
  });
});

describe('splitPane', () => {
  it('replaces the target leaf with a split using the default ratio', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(tree.kind).toBe('split');
    if (tree.kind !== 'split') return;
    expect(tree.id).toBe('s1');
    expect(tree.dir).toBe('horizontal');
    expect(tree.ratio).toBe(DEFAULT_TERM_SPLIT_RATIO);
    expect(tree.a).toEqual({ kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: H1 });
    expect(tree.b).toEqual({ kind: 'leaf', paneId: 'p2', hostId: H2 });
  });

  it('builds a 2×2 grid through nested splits', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    tree = splitPane(tree, 'p2', 'vertical', 'p4', H2, 's3');
    expect(countPanes(tree)).toBe(4);
    // Grid: primary top-left | p2 top-right / p3 bottom-left | p4 bottom-right
    expect(collectLeaves(tree).map((l) => l.paneId)).toEqual([PRIMARY_PANE_ID, 'p3', 'p2', 'p4']);
  });

  it('refuses to split beyond MAX_TERMINAL_PANES', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    for (let i = 2; i <= MAX_TERMINAL_PANES; i++) {
      const next = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', `p${i}`, H1, `s${i}`);
      expect(next).not.toBe(tree);
      tree = next;
    }
    expect(countPanes(tree)).toBe(MAX_TERMINAL_PANES);
    const blocked = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'overflow', H2, 'sx');
    expect(blocked).toBe(tree);
    expect(findPane(blocked, 'overflow')).toBeNull();
  });

  it('honors a custom maxPanes budget', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(splitPane(tree, 'p2', 'vertical', 'p3', H1, 's2', 2)).toBe(tree);
  });

  it('returns the tree unchanged when the target pane is missing', () => {
    const tree = createSinglePaneTree(H1);
    expect(splitPane(tree, 'ghost', 'horizontal', 'p2', H2, 's1')).toBe(tree);
  });
});

describe('closePane', () => {
  it('promotes the sibling when closing a leaf', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    const closed = closePane(tree, PRIMARY_PANE_ID);
    expect(collectLeaves(closed).map((l) => l.paneId)).toEqual(['p3', 'p2']);
    expect(findPane(closed, 'p3')?.hostId).toBe(H1);
  });

  it('unwraps nested splits down to a single leaf', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    tree = closePane(closePane(closePane(tree, 'p3'), 'p2'), PRIMARY_PANE_ID);
    expect(tree).toEqual({ kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: H1 });
  });

  it('protects the last remaining pane', () => {
    const tree = createSinglePaneTree(H1);
    expect(closePane(tree, PRIMARY_PANE_ID)).toBe(tree);
  });

  it('returns the tree unchanged for unknown pane ids', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(closePane(tree, 'ghost')).toBe(tree);
  });
});

describe('setSplitRatio', () => {
  it('clamps the ratio into the terminal split range', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect((setSplitRatio(tree, 's1', 0.1) as { ratio: number }).ratio).toBe(0.25);
    expect((setSplitRatio(tree, 's1', 0.9) as { ratio: number }).ratio).toBe(0.75);
    expect((setSplitRatio(tree, 's1', 0.6) as { ratio: number }).ratio).toBe(0.6);
  });

  it('keeps the same reference when nothing changes', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(setSplitRatio(tree, 's1', DEFAULT_TERM_SPLIT_RATIO)).toBe(tree);
    expect(setSplitRatio(tree, 'ghost', 0.6)).toBe(tree);
    const leaf = createSinglePaneTree(H1);
    expect(setSplitRatio(leaf, 's1', 0.6)).toBe(leaf);
  });

  it('updates only the matching nested split', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    const next = setSplitRatio(tree, 's2', 0.3);
    expect(next).not.toBe(tree);
    expect((next as { ratio: number }).ratio).toBe(DEFAULT_TERM_SPLIT_RATIO);
    const inner = (next as { a: { kind: string; ratio: number } }).a;
    expect(inner.kind).toBe('split');
    expect(inner.ratio).toBe(0.3);
  });
});

describe('computePaneRects', () => {
  it('gives the full bounds to a single pane', () => {
    const tree = createSinglePaneTree(H1);
    expect(computePaneRects(tree).get(PRIMARY_PANE_ID)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('splits a 2-column layout horizontally', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    const rects = computePaneRects(tree);
    expect(rects.get(PRIMARY_PANE_ID)).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(rects.get('p2')).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });

  it('splits a 2-row layout vertically', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'vertical', 'p2', H2, 's1');
    const rects = computePaneRects(tree);
    expect(rects.get(PRIMARY_PANE_ID)).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
    expect(rects.get('p2')).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });

  it('computes a 2×2 grid with nested ratios', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    tree = splitPane(tree, 'p2', 'vertical', 'p4', H2, 's3');
    const rects = computePaneRects(tree);
    // Grid: primary top-left | p2 top-right / p3 bottom-left | p4 bottom-right
    expect(rects.get(PRIMARY_PANE_ID)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(rects.get('p3')).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(rects.get('p2')).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(rects.get('p4')).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('supports an asymmetric ratio and custom bounds', () => {
    const tree = setSplitRatio(
      splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1'),
      's1', 0.25,
    );
    const rects = computePaneRects(tree, { x: 10, y: 20, w: 200, h: 100 });
    expect(rects.get(PRIMARY_PANE_ID)).toEqual({ x: 10, y: 20, w: 50, h: 100 });
    expect(rects.get('p2')).toEqual({ x: 60, y: 20, w: 150, h: 100 });
  });
});

describe('findAdjacentPane', () => {
  it('returns null for unknown panes and single-pane trees', () => {
    const tree = createSinglePaneTree(H1);
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'right')).toBeNull();
    expect(findAdjacentPane(tree, 'ghost', 'right')).toBeNull();
  });

  it('finds the neighbor left/right in a 2-column layout', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'right')).toBe('p2');
    expect(findAdjacentPane(tree, 'p2', 'left')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'left')).toBeNull();
    expect(findAdjacentPane(tree, 'p2', 'right')).toBeNull();
  });

  it('finds the neighbor up/down in a 2-row layout', () => {
    const tree = splitPane(createSinglePaneTree(H1), PRIMARY_PANE_ID, 'vertical', 'p2', H2, 's1');
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'down')).toBe('p2');
    expect(findAdjacentPane(tree, 'p2', 'up')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'up')).toBeNull();
    expect(findAdjacentPane(tree, 'p2', 'down')).toBeNull();
  });

  it('navigates a 2×2 grid precisely', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, PRIMARY_PANE_ID, 'vertical', 'p3', H1, 's2');
    tree = splitPane(tree, 'p2', 'vertical', 'p4', H2, 's3');
    // Grid: primary top-left | p2 top-right / p3 bottom-left | p4 bottom-right
    expect(findAdjacentPane(tree, 'p3', 'right')).toBe('p4');
    expect(findAdjacentPane(tree, 'p3', 'up')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, 'p3', 'down')).toBeNull();
    expect(findAdjacentPane(tree, 'p4', 'left')).toBe('p3');
    expect(findAdjacentPane(tree, 'p4', 'up')).toBe('p2');
    expect(findAdjacentPane(tree, 'p4', 'down')).toBeNull();
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'right')).toBe('p2');
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'down')).toBe('p3');
    expect(findAdjacentPane(tree, 'p2', 'left')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, 'p2', 'down')).toBe('p4');
    expect(findAdjacentPane(tree, 'p3', 'left')).toBeNull();
    expect(findAdjacentPane(tree, 'p3', 'up')).toBe(PRIMARY_PANE_ID);
  });

  it('handles a 1+2 asymmetric split (tall left pane vs stacked right panes)', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, 'p2', 'vertical', 'p3', H2, 's2');
    // Layout: full-height primary on the left, p2 (top) and p3 (bottom) on the right.
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'right')).toBe('p2');
    expect(findAdjacentPane(tree, 'p2', 'left')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, 'p3', 'left')).toBe(PRIMARY_PANE_ID);
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'down')).toBeNull();
    expect(findAdjacentPane(tree, 'p2', 'down')).toBe('p3');
    expect(findAdjacentPane(tree, 'p3', 'up')).toBe('p2');
  });

  it('prefers the larger cross-axis overlap on equal gaps', () => {
    let tree: PaneNode = createSinglePaneTree(H1);
    tree = splitPane(tree, PRIMARY_PANE_ID, 'horizontal', 'p2', H2, 's1');
    tree = splitPane(tree, 'p2', 'vertical', 'p3', H2, 's2');
    // Moving right from primary: p2 (full-height overlap 0.5) beats p3 (no overlap on the y-axis).
    expect(findAdjacentPane(tree, PRIMARY_PANE_ID, 'right')).toBe('p2');
  });
});
