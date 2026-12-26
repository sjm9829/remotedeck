import { describe, expect, it } from 'vitest';
import {
  MAX_TERMINAL_PANES,
  PRIMARY_PANE_ID,
  collectLeaves,
  computePaneRects,
  createSinglePaneTree,
  detectDropEdge,
  splitPaneAtEdge,
  type PaneNode,
} from '../pane-tree.js';

describe('drag-to-split pane helpers', () => {
  it('detects the closest edge of a pane for drop previews', () => {
    expect(detectDropEdge(0.1, 0.5)).toBe('left');
    expect(detectDropEdge(0.9, 0.5)).toBe('right');
    expect(detectDropEdge(0.5, 0.1)).toBe('top');
    expect(detectDropEdge(0.5, 0.9)).toBe('bottom');
  });

  it('places the dropped host on the requested side of the target pane', () => {
    const base = createSinglePaneTree('h1');

    const left = splitPaneAtEdge(base, PRIMARY_PANE_ID, 'left', 'pane-2', 'h2', 'split-2');
    expect(collectLeaves(left).map((l) => l.paneId)).toEqual(['pane-2', PRIMARY_PANE_ID]);
    expect(computePaneRects(left).get('pane-2')).toMatchObject({ x: 0, w: 0.5 });

    const right = splitPaneAtEdge(base, PRIMARY_PANE_ID, 'right', 'pane-2', 'h2', 'split-2');
    expect(collectLeaves(right).map((l) => l.paneId)).toEqual([PRIMARY_PANE_ID, 'pane-2']);
    expect(computePaneRects(right).get('pane-2')).toMatchObject({ x: 0.5, w: 0.5 });

    const top = splitPaneAtEdge(base, PRIMARY_PANE_ID, 'top', 'pane-2', 'h2', 'split-2');
    expect(collectLeaves(top).map((l) => l.paneId)).toEqual(['pane-2', PRIMARY_PANE_ID]);
    expect(computePaneRects(top).get('pane-2')).toMatchObject({ y: 0, h: 0.5 });

    const bottom = splitPaneAtEdge(base, PRIMARY_PANE_ID, 'bottom', 'pane-2', 'h2', 'split-2');
    expect(collectLeaves(bottom).map((l) => l.paneId)).toEqual([PRIMARY_PANE_ID, 'pane-2']);
    expect(computePaneRects(bottom).get('pane-2')).toMatchObject({ y: 0.5, h: 0.5 });
  });

  it('refuses to exceed MAX_TERMINAL_PANES on drop', () => {
    let tree: PaneNode = createSinglePaneTree('h1');
    for (let i = 2; i <= MAX_TERMINAL_PANES; i++) {
      tree = splitPaneAtEdge(tree, PRIMARY_PANE_ID, 'right', `pane-${i}`, 'h2', `split-${i}`);
    }
    const over = splitPaneAtEdge(tree, PRIMARY_PANE_ID, 'bottom', 'pane-overflow', 'h3', 'split-overflow');
    expect(over).toBe(tree);
  });
});
