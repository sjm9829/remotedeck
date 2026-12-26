// Terminal split layout (DOM-free): 주 터미널과 보조 터미널의 좌우/상하 분할
// 상태·비율 계산만 담당하므로 단위 테스트는 DOM 없이 검증한다.

export type TerminalSplitMode = 'none' | 'horizontal' | 'vertical';

export const DEFAULT_TERM_SPLIT_RATIO = 0.5;
export const MIN_TERM_SPLIT_RATIO = 0.25;
export const MAX_TERM_SPLIT_RATIO = 0.75;

/** Clamp the split ratio into [0.25, 0.75]; a NaN input falls back to the default. */
export function clampTermSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_TERM_SPLIT_RATIO;
  return Math.min(MAX_TERM_SPLIT_RATIO, Math.max(MIN_TERM_SPLIT_RATIO, ratio));
}

/**
 * Keyboard resize for the split divider. `horizontal` = side by side, so the
 * divider moves horizontally; `vertical` = stacked. Home/End jump to the
 * bounds, any other key leaves the ratio untouched.
 */
export function resizeTermSplitWithKey(ratio: number, key: string, mode: 'horizontal' | 'vertical', step = 0.05): number {
  if (key === 'Home') return MIN_TERM_SPLIT_RATIO;
  if (key === 'End') return MAX_TERM_SPLIT_RATIO;
  const delta = mode === 'horizontal'
    ? (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0)
    : (key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0);
  if (delta === 0) return ratio;
  return clampTermSplitRatio(ratio + delta);
}

/** Toggle: pressing the active split mode turns the split off. */
export function nextSplitMode(current: TerminalSplitMode, target: 'horizontal' | 'vertical'): TerminalSplitMode {
  return current === target ? 'none' : target;
}
