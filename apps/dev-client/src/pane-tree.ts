// Pure BSP pane tree (DOM-free): N-패인 터미널 타일링을 위한 트리 구조와
// 기하 계산만 담당한다. 상태 보관 없이 순수 함수로만 동작하므로 DOM 없이 검증한다.

import { clampTermSplitRatio, DEFAULT_TERM_SPLIT_RATIO } from './terminal-split.js';

export { DEFAULT_TERM_SPLIT_RATIO };

export const MAX_TERMINAL_PANES = 6;
export const PRIMARY_PANE_ID = 'primary';

export type SplitDirection = 'horizontal' | 'vertical';
export type FocusDirection = 'left' | 'right' | 'up' | 'down';

export interface PaneRect { x: number; y: number; w: number; h: number }

export interface PaneLeaf {
  kind: 'leaf';
  paneId: string;
  hostId: string;
}

export interface PaneSplit {
  kind: 'split';
  id: string;
  dir: SplitDirection;
  ratio: number;
  a: PaneNode;
  b: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

const EPS = 1e-9;

/** A tree with a single leaf spanning the whole surface. */
export function createSinglePaneTree(hostId: string, paneId: string = PRIMARY_PANE_ID): PaneLeaf {
  return { kind: 'leaf', paneId, hostId };
}

/** Leaves in left→right, top→bottom depth-first order. */
export function collectLeaves(node: PaneNode): PaneLeaf[] {
  if (node.kind === 'leaf') return [node];
  return [...collectLeaves(node.a), ...collectLeaves(node.b)];
}

export function countPanes(node: PaneNode): number {
  return collectLeaves(node).length;
}

export function findPane(node: PaneNode, paneId: string): PaneLeaf | null {
  if (node.kind === 'leaf') return node.paneId === paneId ? node : null;
  return findPane(node.a, paneId) ?? findPane(node.b, paneId);
}

/**
 * Split the leaf with `targetPaneId` in `dir`, inserting `newPaneId` as the
 * second child. Returns the tree unchanged when the target is missing or the
 * pane budget is already exhausted.
 */
export function splitPane(
  node: PaneNode,
  targetPaneId: string,
  dir: SplitDirection,
  newPaneId: string,
  newHostId: string,
  splitId: string,
  maxPanes: number = MAX_TERMINAL_PANES,
): PaneNode {
  const target = findPane(node, targetPaneId);
  if (!target || countPanes(node) >= maxPanes) return node;
  return replaceLeaf(node, targetPaneId, {
    kind: 'split',
    id: splitId,
    dir,
    ratio: DEFAULT_TERM_SPLIT_RATIO,
    a: { kind: 'leaf', paneId: target.paneId, hostId: target.hostId },
    b: { kind: 'leaf', paneId: newPaneId, hostId: newHostId },
  });
}

/** Remove the leaf with `targetPaneId`, promoting its sibling. Keeps the last pane. */
export function closePane(node: PaneNode, targetPaneId: string): PaneNode {
  if (node.kind === 'leaf' || countPanes(node) <= 1) return node;
  if (!findPane(node, targetPaneId)) return node;
  return removeLeaf(node, targetPaneId);
}

function removeLeaf(node: PaneNode, paneId: string): PaneNode {
  if (node.kind === 'split') {
    if (node.a.kind === 'leaf' && node.a.paneId === paneId) return node.b;
    if (node.b.kind === 'leaf' && node.b.paneId === paneId) return node.a;
    return { ...node, a: removeLeaf(node.a, paneId), b: removeLeaf(node.b, paneId) };
  }
  return node;
}

function replaceLeaf(node: PaneNode, paneId: string, next: PaneSplit): PaneNode {
  if (node.kind === 'leaf') return node.paneId === paneId ? next : node;
  return { ...node, a: replaceLeaf(node.a, paneId, next), b: replaceLeaf(node.b, paneId, next) };
}

/**
 * Update one split's ratio (clamped into the terminal split range). Returns
 * the same reference when the split is missing or the value does not change.
 */
export function setSplitRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  const next = clampTermSplitRatio(ratio);
  if (node.kind === 'split') {
    if (node.id === splitId) {
      return clampTermSplitRatio(node.ratio) === next ? node : { ...node, ratio: next };
    }
    const a = setSplitRatio(node.a, splitId, next);
    const b = setSplitRatio(node.b, splitId, next);
    return a === node.a && b === node.b ? node : { ...node, a, b };
  }
  return node;
}

/** Normalized (unit-surface) rectangles for every leaf, keyed by paneId. */
export function computePaneRects(
  node: PaneNode,
  bounds: PaneRect = { x: 0, y: 0, w: 1, h: 1 },
): Map<string, PaneRect> {
  const rects = new Map<string, PaneRect>();
  computeRects(node, bounds, rects);
  return rects;
}

function computeRects(node: PaneNode, bounds: PaneRect, out: Map<string, PaneRect>): void {
  if (node.kind === 'leaf') {
    out.set(node.paneId, { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
    return;
  }
  if (node.dir === 'horizontal') {
    const aw = bounds.w * node.ratio;
    computeRects(node.a, { x: bounds.x, y: bounds.y, w: aw, h: bounds.h }, out);
    computeRects(node.b, { x: bounds.x + aw, y: bounds.y, w: bounds.w - aw, h: bounds.h }, out);
  } else {
    const ah = bounds.h * node.ratio;
    computeRects(node.a, { x: bounds.x, y: bounds.y, w: bounds.w, h: ah }, out);
    computeRects(node.b, { x: bounds.x, y: bounds.y + ah, w: bounds.w, h: bounds.h - ah }, out);
  }
}

/**
 * The pane immediately adjacent to `currentPaneId` in `direction`, based on the
 * normalized geometry. Requires the cross axis to overlap and picks the
 * nearest gap (ties: larger overlap, then closer center).
 */
export function findAdjacentPane(
  node: PaneNode,
  currentPaneId: string,
  direction: FocusDirection,
): string | null {
  const rects = computePaneRects(node);
  const current = rects.get(currentPaneId);
  if (!current) return null;
  const curCx = current.x + current.w / 2;
  const curCy = current.y + current.h / 2;

  let best: { paneId: string; gap: number; overlap: number; dist: number } | null = null;
  for (const [paneId, rect] of rects) {
    if (paneId === currentPaneId) continue;
    let gap: number;
    let overlap: number;
    if (direction === 'right') {
      gap = rect.x - (current.x + current.w);
      overlap = Math.min(current.y + current.h, rect.y + rect.h) - Math.max(current.y, rect.y);
    } else if (direction === 'left') {
      gap = current.x - (rect.x + rect.w);
      overlap = Math.min(current.y + current.h, rect.y + rect.h) - Math.max(current.y, rect.y);
    } else if (direction === 'down') {
      gap = rect.y - (current.y + current.h);
      overlap = Math.min(current.x + current.w, rect.x + rect.w) - Math.max(current.x, rect.x);
    } else {
      gap = current.y - (rect.y + rect.h);
      overlap = Math.min(current.x + current.w, rect.x + rect.w) - Math.max(current.x, rect.x);
    }
    if (gap < -EPS || overlap <= EPS) continue;
    const dist = Math.hypot(rect.x + rect.w / 2 - curCx, rect.y + rect.h / 2 - curCy);
    const better = !best
      || gap < best.gap - EPS
      || (Math.abs(gap - best.gap) <= EPS
        && (overlap > best.overlap + EPS
          || (Math.abs(overlap - best.overlap) <= EPS && dist < best.dist)));
    if (better) best = { paneId, gap, overlap, dist };
  }
  return best ? best.paneId : null;
}
