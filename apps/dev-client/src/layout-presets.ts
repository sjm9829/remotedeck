// Workspace layout presets: save the current BSP pane tree under a name and
// restore it later with its exact split topology and ratios. Storage and
// validation live here (DOM-free apart from localStorage); LayoutPresetModal
// only renders them.

import { PRIMARY_PANE_ID, collectLeaves, createSinglePaneTree, sanitizePaneNode, type PaneLeaf, type PaneNode } from './pane-tree.js';

export const LAYOUT_PRESETS_STORAGE_KEY = 'remotedeck:layout-presets:v1';

export interface SavedLayoutPreset {
  id: string;
  name: string;
  tree: PaneNode;
  createdAt: number;
}

function toSavedPreset(entry: unknown): SavedLayoutPreset | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const v = entry as Record<string, unknown>;
  if (typeof v.id !== 'string' || v.id === '' || typeof v.name !== 'string' || v.name === '') return undefined;
  if (typeof v.createdAt !== 'number' || !Number.isFinite(v.createdAt)) return undefined;
  const tree = sanitizePaneNode(v.tree);
  if (!tree) return undefined;
  return { id: v.id, name: v.name, tree, createdAt: v.createdAt };
}

/** Saved presets from localStorage, dropping any malformed entry. Empty when storage is missing or corrupt. */
export function loadLayoutPresets(): SavedLayoutPreset[] {
  try {
    const raw = localStorage.getItem(LAYOUT_PRESETS_STORAGE_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      const preset = toSavedPreset(entry);
      return preset ? [preset] : [];
    });
  } catch {
    return [];
  }
}

export function saveLayoutPresets(presets: readonly SavedLayoutPreset[]): void {
  try { localStorage.setItem(LAYOUT_PRESETS_STORAGE_KEY, JSON.stringify(presets)); } catch { /* storage unavailable or full; preference only */ }
}

export type NormalizedPresetName = { ok: true; value: string } | { ok: false; reason: string };

/** Trim and validate a preset name from the save form (non-empty, at most 60 characters). */
export function normalizePresetName(name: string): NormalizedPresetName {
  const value = name.trim();
  if (value === '') return { ok: false, reason: '프리셋 이름을 입력해 주세요.' };
  if (value.length > 60) return { ok: false, reason: '프리셋 이름은 60자 이하로 입력해 주세요.' };
  return { ok: true, value };
}

/** Build a persistable preset; the tree is sanitized and cloned so later edits cannot leak into storage. */
export function createSavedLayoutPreset(name: string, tree: PaneNode, id: string, now = Date.now()): SavedLayoutPreset {
  const normalized = normalizePresetName(name);
  const fallbackHost = collectLeaves(tree).find((leaf) => leaf.paneId === PRIMARY_PANE_ID)?.hostId ?? '';
  const safeTree = sanitizePaneNode(tree) ?? createSinglePaneTree(fallbackHost);
  return { id, name: normalized.ok ? normalized.value : name.trim(), tree: safeTree, createdAt: now };
}

/**
 * Rebuild `savedTree` as a live tree for this tab. The primary leaf stays attached
 * to the tab's primary host (`fallbackHostId`); every other leaf resolves its
 * saved host against `validHostIds` (unknown hosts fall back too) and reuses a
 * same-host secondary pane from `current` when one is free, so live sessions
 * survive. Split directions and ratios come from the saved tree verbatim.
 */
export function instantiateSavedPreset(
  current: PaneNode,
  savedTree: PaneNode,
  fallbackHostId: string,
  validHostIds: ReadonlySet<string>,
  nextIds: () => { paneId: string; splitId: string },
): PaneNode {
  const pool = collectLeaves(current).filter((leaf) => leaf.paneId !== PRIMARY_PANE_ID);
  const usedPaneIds = new Set<string>();
  const resolveLeaf = (leaf: PaneLeaf): PaneLeaf => {
    if (leaf.paneId === PRIMARY_PANE_ID) return { kind: 'leaf', paneId: PRIMARY_PANE_ID, hostId: fallbackHostId };
    const resolvedHostId = validHostIds.has(leaf.hostId) ? leaf.hostId : fallbackHostId;
    const index = pool.findIndex((candidate) => !usedPaneIds.has(candidate.paneId) && candidate.hostId === resolvedHostId);
    if (index >= 0) {
      usedPaneIds.add(pool[index].paneId);
      return pool[index];
    }
    const ids = nextIds();
    return { kind: 'leaf', paneId: ids.paneId, hostId: resolvedHostId };
  };
  const build = (node: PaneNode): PaneNode => {
    if (node.kind === 'leaf') return resolveLeaf(node);
    return { kind: 'split', id: nextIds().splitId, dir: node.dir, ratio: node.ratio, a: build(node.a), b: build(node.b) };
  };
  return build(savedTree);
}
