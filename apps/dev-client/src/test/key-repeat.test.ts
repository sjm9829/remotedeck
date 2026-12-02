import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKeyRepeat, type RepeatTimers } from '../key-repeat.js';

// Wrap the (fake) globals at call time so vitest's fake timers are used.
const fakeTimers: RepeatTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

describe('key repeat controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends once on start, nothing before 400ms, then every 60ms', () => {
    const repeat = createKeyRepeat(400, 60, fakeTimers);
    let sends = 0;
    repeat.start(() => { sends += 1; });
    expect(sends).toBe(1);
    vi.advanceTimersByTime(399);
    expect(sends).toBe(1);
    vi.advanceTimersByTime(1);
    expect(sends).toBe(1);
    vi.advanceTimersByTime(60);
    expect(sends).toBe(2);
    vi.advanceTimersByTime(120);
    expect(sends).toBe(4);
  });

  it('stop() halts the repetition', () => {
    const repeat = createKeyRepeat(400, 60, fakeTimers);
    let sends = 0;
    repeat.start(() => { sends += 1; });
    vi.advanceTimersByTime(460);
    expect(sends).toBe(2);
    repeat.stop();
    vi.advanceTimersByTime(1000);
    expect(sends).toBe(2);
    expect(repeat.isRunning).toBe(false);
  });

  it('stop() before the delay elapses cancels the pending interval', () => {
    const repeat = createKeyRepeat(400, 60, fakeTimers);
    let sends = 0;
    repeat.start(() => { sends += 1; });
    repeat.stop();
    vi.advanceTimersByTime(1000);
    expect(sends).toBe(1);
  });

  it('start() while running replaces the previous timer', () => {
    const repeat = createKeyRepeat(400, 60, fakeTimers);
    let sends = 0;
    const send = () => { sends += 1; };
    repeat.start(send);
    vi.advanceTimersByTime(400);
    vi.advanceTimersByTime(60);
    expect(sends).toBe(2);
    // Restart: one immediate send, and the old interval must not fire anymore.
    repeat.start(send);
    expect(sends).toBe(3);
    vi.advanceTimersByTime(400 + 60 * 3);
    expect(sends).toBe(6);
  });
});
