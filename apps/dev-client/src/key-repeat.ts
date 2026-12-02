// Hold-to-repeat controller for the mobile key bar.
//
// DOM-free on purpose: the timer functions are injected, so unit tests can
// drive it with fake timers. One controller owns at most one pending delay
// timer plus one interval; start() always replaces whatever was running.

export interface RepeatTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const defaultRepeatTimers: RepeatTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface KeyRepeatController {
  /** Sends once immediately, then keeps sending every intervalMs after delayMs. */
  start(send: () => void): void;
  stop(): void;
  readonly isRunning: boolean;
}

export function createKeyRepeat(
  delayMs: number,
  intervalMs: number,
  timers: RepeatTimers = defaultRepeatTimers,
): KeyRepeatController {
  let delayHandle: unknown = null;
  let intervalHandle: unknown = null;
  let running = false;
  const clearAll = () => {
    if (delayHandle !== null) timers.clearTimeout(delayHandle);
    if (intervalHandle !== null) timers.clearInterval(intervalHandle);
    delayHandle = null;
    intervalHandle = null;
    running = false;
  };
  return {
    start(send) {
      clearAll();
      send();
      running = true;
      delayHandle = timers.setTimeout(() => {
        delayHandle = null;
        intervalHandle = timers.setInterval(send, intervalMs);
      }, delayMs);
    },
    stop: clearAll,
    get isRunning() {
      return running;
    },
  };
}
