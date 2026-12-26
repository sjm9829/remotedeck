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

/** Switch the target leaf to another hostId. Returns the same reference when unchanged. */
export function setPaneHost(node: PaneNode, paneId: string, hostId: string): PaneNode {
  if (node.kind === 'leaf') {
    if (node.paneId !== paneId || node.hostId === hostId) return node;
    return { ...node, hostId };
  }
  const a = setPaneHost(node.a, paneId, hostId);
  const b = setPaneHost(node.b, paneId, hostId);
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export type LayoutPreset = 'single' | 'columns2' | 'grid2x2';

/**
 * Rebuild the tree into a named preset while reusing the primary leaf and as many
 * existing secondary leaves (in order) as fit, so live sessions survive preset switches.
 */
export function applyLayoutPreset(
  current: PaneNode,
  preset: LayoutPreset,
  defaultHostId: string,
  nextIds: () => { paneId: string; splitId: string },
): PaneNode {
  const existing = collectLeaves(current);
  const primary = existing.find((leaf) => leaf.paneId === PRIMARY_PANE_ID) ?? createSinglePaneTree(defaultHostId);
  const extras = existing.filter((leaf) => leaf.paneId !== PRIMARY_PANE_ID);
  const pick = (index: number): { leaf: PaneLeaf; splitId: string } => {
    const ids = nextIds();
    const reused = extras[index];
    return {
      leaf: reused ? { kind: 'leaf', paneId: reused.paneId, hostId: reused.hostId } : { kind: 'leaf', paneId: ids.paneId, hostId: defaultHostId },
      splitId: ids.splitId,
    };
  };
  if (preset === 'single') return primary;
  if (preset === 'columns2') {
    const right = pick(0);
    return { kind: 'split', id: right.splitId, dir: 'horizontal', ratio: DEFAULT_TERM_SPLIT_RATIO, a: primary, b: right.leaf };
  }
  const p2 = pick(0);
  const p3 = pick(1);
  const p4 = pick(2);
  const rootSplitId = nextIds().splitId;
  return {
    kind: 'split',
    id: rootSplitId,
    dir: 'vertical',
    ratio: DEFAULT_TERM_SPLIT_RATIO,
    a: { kind: 'split', id: p2.splitId, dir: 'horizontal', ratio: DEFAULT_TERM_SPLIT_RATIO, a: primary, b: p2.leaf },
    b: { kind: 'split', id: p4.splitId, dir: 'horizontal', ratio: DEFAULT_TERM_SPLIT_RATIO, a: p3.leaf, b: p4.leaf },
  };
}

/** Validate and clamp a persisted BSP tree from sessionStorage; returns undefined if invalid. */
export function sanitizePaneNode(value: unknown, maxPanes: number = MAX_TERMINAL_PANES): PaneNode | undefined {
  const seen = new Set<string>();
  const parse = (raw: unknown): PaneNode | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const v = raw as Record<string, unknown>;
    if (v.kind === 'leaf') {
      if (typeof v.paneId !== 'string' || v.paneId === '' || typeof v.hostId !== 'string' || v.hostId === '') return undefined;
      if (seen.has(v.paneId) || seen.size >= maxPanes) return undefined;
      seen.add(v.paneId);
      return { kind: 'leaf', paneId: v.paneId, hostId: v.hostId };
    }
    if (v.kind === 'split') {
      if (typeof v.id !== 'string' || v.id === '' || (v.dir !== 'horizontal' && v.dir !== 'vertical')) return undefined;
      const a = parse(v.a);
      const b = parse(v.b);
      if (!a || !b) return undefined;
      const ratio = typeof v.ratio === 'number' ? clampTermSplitRatio(v.ratio) : DEFAULT_TERM_SPLIT_RATIO;
      return { kind: 'split', id: v.id, dir: v.dir, ratio, a, b };
    }
    return undefined;
  };
  const node = parse(value);
  if (!node || !seen.has(PRIMARY_PANE_ID)) return undefined;
  return node;
}

/** Highest numeric suffix in `pane-<n>` / `split-<n>` ids so newly generated ids never collide. */
export function maxPaneSeq(node: PaneNode): number {
  let max = 1;
  const walk = (n: PaneNode): void => {
    if (n.kind === 'leaf') {
      const m = /^pane-(\d+)$/.exec(n.paneId);
      if (m) max = Math.max(max, Number(m[1]));
      return;
    }
    const m = /^split-(\d+)$/.exec(n.id);
    if (m) max = Math.max(max, Number(m[1]));
    walk(n.a);
    walk(n.b);
  };
  walk(node);
  return max;
}

export type DropEdge = 'left' | 'right' | 'top' | 'bottom';

/** Pick the closest edge of a unit pane box for a drop at normalized (relX, relY) in [0, 1]. */
export function detectDropEdge(relX: number, relY: number): DropEdge {
  const x = Math.min(1, Math.max(0, relX));
  const y = Math.min(1, Math.max(0, relY));
  const dRight = 1 - x;
  const dLeft = x;
  const dBottom = 1 - y;
  const dTop = y;
  const min = Math.min(dRight, dLeft, dBottom, dTop);
  if (min === dRight) return 'right';
  if (min === dLeft) return 'left';
  if (min === dBottom) return 'bottom';
  return 'top';
}

/**
 * Split `targetPaneId` along any of its four edges (`left` / `right` / `top` / `bottom`).
 * Dropping on `left` or `top` places the new pane first (`a`); `right` or `bottom` places it second (`b`).
 */
export function splitPaneAtEdge(
  node: PaneNode,
  targetPaneId: string,
  edge: DropEdge,
  newPaneId: string,
  newHostId: string,
  splitId: string,
  maxPanes: number = MAX_TERMINAL_PANES,
): PaneNode {
  const target = findPane(node, targetPaneId);
  if (!target || countPanes(node) >= maxPanes) return node;
  const dir: SplitDirection = edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical';
  const existing: PaneLeaf = { kind: 'leaf', paneId: target.paneId, hostId: target.hostId };
  const added: PaneLeaf = { kind: 'leaf', paneId: newPaneId, hostId: newHostId };
  const before = edge === 'left' || edge === 'top';
  return replaceLeaf(node, targetPaneId, {
    kind: 'split',
    id: splitId,
    dir,
    ratio: DEFAULT_TERM_SPLIT_RATIO,
    a: before ? added : existing,
    b: before ? existing : added,
  });
}

/** Where a drag landed on a pane box: one of the four edges, or the center for a plain swap. */
export type DropZone = DropEdge | 'center';

/** Like detectDropEdge, but an (allowCenter) drop inside the middle 50% box returns 'center'. */
export function detectDropZone(relX: number, relY: number, allowCenter: boolean): DropZone {
  const x = Math.min(1, Math.max(0, relX));
  const y = Math.min(1, Math.max(0, relY));
  if (allowCenter && x >= 0.25 && x <= 0.75 && y >= 0.25 && y <= 0.75) return 'center';
  return detectDropEdge(x, y);
}

/** Swap the two leaves (paneId + hostId) while keeping every split and ratio untouched. */
export function swapPanes(node: PaneNode, paneIdA: string, paneIdB: string): PaneNode {
  if (paneIdA === paneIdB) return node;
  const a = findPane(node, paneIdA);
  const b = findPane(node, paneIdB);
  if (!a || !b) return node;
  const swap = (part: PaneNode): PaneNode => {
    if (part.kind === 'leaf') {
      if (part.paneId === paneIdA) return { kind: 'leaf', paneId: b.paneId, hostId: b.hostId };
      if (part.paneId === paneIdB) return { kind: 'leaf', paneId: a.paneId, hostId: a.hostId };
      return part;
    }
    return { ...part, a: swap(part.a), b: swap(part.b) };
  };
  return swap(node);
}

/**
 * Detach `sourcePaneId` and re-attach it along `edge` of `targetPaneId`, without
 * closing its live session (the leaf keeps its paneId and hostId). The source is
 * removed first so a full tree can still absorb the moved pane into its own slot.
 */
export function movePaneToEdge(node: PaneNode, sourcePaneId: string, targetPaneId: string, edge: DropEdge, splitId: string): PaneNode {
  if (sourcePaneId === targetPaneId || countPanes(node) <= 1) return node;
  const src = findPane(node, sourcePaneId);
  const dst = findPane(node, targetPaneId);
  if (!src || !dst) return node;
  const reduced = removeLeaf(node, sourcePaneId);
  return splitPaneAtEdge(reduced, targetPaneId, edge, src.paneId, src.hostId, splitId, MAX_TERMINAL_PANES + 1);
}
