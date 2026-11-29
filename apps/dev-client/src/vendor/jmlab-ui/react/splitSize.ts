// Master-detail split sizing (2026-11-28): pure clamping plus a localStorage
// shim so a dragged list width survives reloads. Nothing here may throw — the
// callers render during drag and a storage failure must never break the page.

export interface SplitLimits {
  minMaster?: number;
  minDetail?: number;
  handle?: number;
}

const SPLIT_DEFAULTS = {minMaster: 280, minDetail: 320, handle: 8} as const;

/** Master width in px after clamping so both panes keep their minimum. When the
 * container is too small for both minimums, the largest valid value (>= 0). */
export function clampSplit(masterPx: number, containerPx: number, limits: SplitLimits = {}): number {
  const {minMaster = SPLIT_DEFAULTS.minMaster, minDetail = SPLIT_DEFAULTS.minDetail,
    handle = SPLIT_DEFAULTS.handle} = limits;
  if (!Number.isFinite(masterPx) || !Number.isFinite(containerPx)) return 0;
  if (containerPx <= 0) return 0;
  const max = Math.max(0, containerPx - minDetail - handle);
  if (minMaster >= max) return max;
  return Math.min(max, Math.max(minMaster, Math.round(masterPx)));
}

/** 2026-11-29: default pane width for a share of the container, minus the
 * handle — used when a pane has no stored width yet. Never negative. */
export function shareSplit(containerPx: number, share: number, handle = 8): number {
  if (!Number.isFinite(containerPx) || !Number.isFinite(share) || containerPx <= 0 || share <= 0) return 0;
  return Math.max(0, Math.round((containerPx - handle) * share));
}

export function splitStorageKey(key: string): string {
  return `wb.split.${key}`;
}

function storage(): Storage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

/** Stored master width in px, or null when absent, junky or unavailable. */
export function readSplit(key: string): number | null {
  try {
    const raw = storage()?.getItem(splitStorageKey(key)) ?? null;
    if (raw === null) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return null;
    return value;
  } catch {
    return null;
  }
}

/** Persist the master width; a full or unavailable storage is silently ignored. */
export function writeSplit(key: string, px: number): void {
  try {
    storage()?.setItem(splitStorageKey(key), String(px));
  } catch {
    // Ignore: a quota or privacy-mode failure must not break the drag.
  }
}

/** Drop the stored width so the pane returns to its CSS default. */
export function clearSplit(key: string): void {
  try {
    storage()?.removeItem(splitStorageKey(key));
  } catch {
    // Ignore, same as writeSplit.
  }
}
