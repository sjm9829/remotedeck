import { describe, expect, it } from 'vitest';
import {
  EMPTY_MODIFIER_BAR,
  MOBILE_KEY_ROWS,
  MODIFIER_DOUBLE_TAP_MS,
  REPEAT_DELAY_MS,
  REPEAT_INTERVAL_MS,
  afterModifierUse,
  tapModifier,
} from '../mobile-keys.js';

describe('mobile key bar row 2', () => {
  it('orders arrows left, up, down, right then the paging/editing keys', () => {
    expect(MOBILE_KEY_ROWS[1].map((key) => key.id)).toEqual(['left', 'up', 'down', 'right', 'pgup', 'pgdn', 'home', 'end']);
    expect(MOBILE_KEY_ROWS[1].map((key) => key.label)).toEqual(['\u2190', '\u2191', '\u2193', '\u2192', 'PgUp', 'PgDn', 'Home', 'End']);
  });

  it('keeps ids, titles and byte payloads unchanged', () => {
    const byId = new Map(MOBILE_KEY_ROWS[1].map((key) => [key.id, key]));
    expect(byId.get('left')?.data).toBe('\x1b[D');
    expect(byId.get('up')?.title).toBe('위쪽');
    expect(byId.get('down')?.title).toBe('아래쪽');
    expect(byId.get('right')?.title).toBe('오른쪽');
    expect(byId.get('left')?.title).toBe('왼쪽');
    expect(byId.get('pgup')?.data).toBe('\x1b[5~');
    expect(byId.get('home')?.data).toBe('\x1b[H');
    expect(byId.get('end')?.data).toBe('\x1b[F');
  });

  it('marks arrows and paging keys as repeat keys, nothing else', () => {
    const repeatIds = new Set(['up', 'down', 'left', 'right', 'pgup', 'pgdn']);
    for (const key of MOBILE_KEY_ROWS.flat()) {
      expect(Boolean(key.repeat), `repeat flag of ${key.id}`).toBe(repeatIds.has(key.id));
    }
  });

  it('exposes the repeat and double-tap timing constants', () => {
    expect(REPEAT_DELAY_MS).toBe(400);
    expect(REPEAT_INTERVAL_MS).toBe(60);
    expect(MODIFIER_DOUBLE_TAP_MS).toBe(350);
  });
});

describe('tapModifier lock model', () => {
  it('arms an off modifier as single use and records the tap', () => {
    const bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 1000);
    expect(bar.armed).toEqual({ ctrl: true, alt: false });
    expect(bar.locked).toEqual({ ctrl: false, alt: false });
    expect(bar.lastTap).toEqual({ name: 'ctrl', at: 1000 });
  });

  it('turns an armed modifier off on a slow second tap', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 1000);
    bar = tapModifier(bar, 'ctrl', 1000 + MODIFIER_DOUBLE_TAP_MS + 1);
    expect(bar.armed.ctrl).toBe(false);
    expect(bar.locked.ctrl).toBe(false);
    expect(bar.lastTap).toBeNull();
  });

  it('locks an armed modifier on a quick double tap while keeping it armed', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'alt', 2000);
    bar = tapModifier(bar, 'alt', 2000 + MODIFIER_DOUBLE_TAP_MS - 1);
    expect(bar.armed.alt).toBe(true);
    expect(bar.locked.alt).toBe(true);
  });

  it('unlocks a locked modifier completely on the next tap', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 0);
    bar = tapModifier(bar, 'ctrl', 10);
    expect(bar.locked.ctrl).toBe(true);
    bar = tapModifier(bar, 'ctrl', 20);
    expect(bar.armed.ctrl).toBe(false);
    expect(bar.locked.ctrl).toBe(false);
    expect(bar.lastTap).toBeNull();
  });

  it('leaves the other modifier untouched when tapping one', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 0);
    bar = tapModifier(bar, 'alt', 5);
    expect(bar.armed).toEqual({ ctrl: true, alt: true });
    expect(bar.locked).toEqual({ ctrl: false, alt: false });
    expect(bar.lastTap).toEqual({ name: 'alt', at: 5 });
    // Tapping ctrl again: the previous tap was alt, so no lock, ctrl turns off.
    bar = tapModifier(bar, 'ctrl', 10);
    expect(bar.armed).toEqual({ ctrl: false, alt: true });
    expect(bar.locked).toEqual({ ctrl: false, alt: false });
  });

  it('does not lock on double taps of different modifiers', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 0);
    bar = tapModifier(bar, 'alt', 100);
    bar = tapModifier(bar, 'ctrl', 200);
    bar = tapModifier(bar, 'alt', 300);
    expect(bar.locked).toEqual({ ctrl: false, alt: false });
  });

  it('afterModifierUse keeps locked modifiers armed and clears single-use ones', () => {
    let bar = tapModifier(EMPTY_MODIFIER_BAR, 'ctrl', 0);
    bar = tapModifier(bar, 'ctrl', 10);
    bar = tapModifier(bar, 'alt', 20);
    const after = afterModifierUse(bar);
    expect(after.armed).toEqual({ ctrl: true, alt: false });
    expect(after.locked).toEqual({ ctrl: true, alt: false });
    expect(after.lastTap).toBeNull();
  });

  it('afterModifierUse clears everything when nothing is locked', () => {
    const bar = tapModifier(EMPTY_MODIFIER_BAR, 'alt', 0);
    expect(afterModifierUse(bar)).toEqual({
      armed: { ctrl: false, alt: false },
      locked: { ctrl: false, alt: false },
      lastTap: null,
    });
  });
});
