import { describe, it, expect } from 'vitest';
import { linesForDelta, momentumAlive, decayVelocity, touchScrollLocks } from '../terminal-touch-scroll.js';

describe('touchScrollLocks', () => {
  it('locks only on a clearly vertical drag', () => {
    expect(touchScrollLocks(2, -40)).toBe(true);
    expect(touchScrollLocks(40, -2)).toBe(false);
    expect(touchScrollLocks(3, 5)).toBe(false);
  });
});

describe('linesForDelta', () => {
  it('maps an up-drag to lines toward the bottom', () => {
    expect(linesForDelta(-20, 20)).toBe(1);
    expect(linesForDelta(20, 20)).toBe(-1);
  });

  it('survives an unmeasured line height', () => {
    expect(linesForDelta(-20, 0)).toBe(0);
  });
});

describe('momentum decay', () => {
  it('keeps a fling alive while fast and stops it when slow', () => {
    expect(momentumAlive(0.5)).toBe(true);
    expect(momentumAlive(0.01)).toBe(false);
  });

  it('decays toward zero a little slower than a frame at a time', () => {
    expect(decayVelocity(1, 16)).toBeCloseTo(0.94, 5);
    expect(Math.abs(decayVelocity(1, 32))).toBeLessThan(Math.abs(decayVelocity(1, 16)));
  });
});
