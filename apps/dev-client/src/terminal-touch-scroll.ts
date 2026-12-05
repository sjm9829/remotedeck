// Terminal touch scroll (2026-12-05): xterm.js' own viewport is the only way
// a finger can move the scrollback, and on iOS the WebGL screen sits over it
// and momentum never kicks in, so a swipe stutters or does nothing. This turns
// a clearly vertical drag on the terminal into scrollLines() calls with our
// own momentum. Taps, long-presses (selection) and horizontal drags pass
// through untouched — the lock rule mirrors the mail-list swipe.

export interface TouchScrollTarget {
  /** Positive n scrolls the viewport toward the bottom (newer output). */
  scrollLines(n: number): void;
  /** One terminal row's height in CSS pixels, measured fresh per gesture. */
  measureLineHeight(): number;
}

/** A touch only becomes a scroll when it is clearly vertical, so taps,
 * selection presses and horizontal swipes never lose their meaning. */
export function touchScrollLocks(dx: number, dy: number): boolean {
  return Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx);
}

/** Lines a finger delta of dy px maps to: an up-drag (dy < 0) moves the view
 * toward the bottom. Fractional on purpose — the caller accumulates the rest. */
export function linesForDelta(dy: number, lineHeight: number): number {
  if (lineHeight <= 0) return 0;
  return -dy / lineHeight;
}

/** Momentum velocity (px/ms) below which a fling stops. */
const MOMENTUM_STOP = 0.02;
/** Per-frame velocity retention of a fling. */
const MOMENTUM_DECAY = 0.94;

export function decayVelocity(velocity: number, dtMs: number): number {
  return velocity * Math.pow(MOMENTUM_DECAY, dtMs / 16);
}

export function momentumAlive(velocity: number): boolean {
  return Math.abs(velocity) > MOMENTUM_STOP;
}

/** One terminal row's height, measured from the mounted rows; a fallback keeps
 * the math alive before the first render lands. */
export function measureTerminalLineHeight(element: HTMLElement | null | undefined, rows: number): number {
  const rowsEl = element?.querySelector('.xterm-rows');
  if (rowsEl instanceof HTMLElement && rows > 0 && rowsEl.scrollHeight > 0) {
    return Math.max(6, rowsEl.scrollHeight / rows);
  }
  return 20;
}

/** Wire the gesture onto the terminal mount. Returns the cleanup. */
export function attachTouchScroll(el: HTMLElement, target: TouchScrollTarget): () => void {
  let x0 = 0;
  let y0 = 0;
  let prevY = 0;
  let prevT = 0;
  let velocity = 0; // px/ms, positive = finger moving down
  let locked = false;
  let remainder = 0; // fractional lines the last scrollLines() dropped
  let fling = 0; // rAF handle of the running momentum

  const stopFling = () => {
    if (fling) { cancelAnimationFrame(fling); fling = 0; }
  };

  const onTouchStart = (event: TouchEvent) => {
    stopFling();
    if (event.touches.length !== 1) { locked = false; return; }
    const touch = event.touches[0];
    x0 = touch.clientX; y0 = touch.clientY;
    prevY = touch.clientY; prevT = event.timeStamp;
    velocity = 0; remainder = 0; locked = false;
  };

  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length !== 1) { locked = false; return; }
    const touch = event.touches[0];
    if (!locked) {
      if (!touchScrollLocks(touch.clientX - x0, touch.clientY - y0)) {
        prevY = touch.clientY; prevT = event.timeStamp;
        return;
      }
      locked = true;
    }
    event.preventDefault();
    const dt = Math.max(1, event.timeStamp - prevT);
    const stepY = touch.clientY - prevY;
    velocity = velocity * 0.7 + (stepY / dt) * 0.3;
    prevY = touch.clientY;
    prevT = event.timeStamp;
    remainder += linesForDelta(stepY, target.measureLineHeight());
    const whole = Math.trunc(remainder);
    if (whole !== 0) {
      remainder -= whole;
      target.scrollLines(whole);
    }
  };

  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length !== 0) return;
    if (!locked || !momentumAlive(velocity)) { locked = false; return; }
    locked = false;
    let lastT = event.timeStamp;
    let v = velocity;
    const tick = (now: number) => {
      const dt = Math.max(1, now - lastT);
      lastT = now;
      remainder += linesForDelta(momentumStepPx(v, dt), target.measureLineHeight());
      const whole = Math.trunc(remainder);
      if (whole !== 0) {
        remainder -= whole;
        target.scrollLines(whole);
      }
      v = decayVelocity(v, dt);
      if (momentumAlive(v)) fling = requestAnimationFrame(tick);
      else fling = 0;
    };
    fling = requestAnimationFrame(tick);
  };

  el.addEventListener('touchstart', onTouchStart, {passive: true});
  el.addEventListener('touchmove', onTouchMove, {passive: false});
  el.addEventListener('touchend', onTouchEnd, {passive: true});
  el.addEventListener('touchcancel', () => { locked = false; stopFling(); }, {passive: true});
  return () => {
    stopFling();
    el.removeEventListener('touchstart', onTouchStart);
    el.removeEventListener('touchmove', onTouchMove);
    el.removeEventListener('touchend', onTouchEnd);
  };
}

/** px the finger would have travelled this frame at velocity v. */
function momentumStepPx(velocity: number, dtMs: number): number {
  return velocity * dtMs;
}
