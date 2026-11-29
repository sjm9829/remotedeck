import {useEffect, useState, type KeyboardEvent} from 'react';

/**
 * Arrow-key navigation (Left/Right/Home/End) across `[role="tab"]` buttons
 * inside a `[role="tablist"]` container.
 */
export function handleTabListKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
  if (tabs.length < 2) return;
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index === -1) return;
  event.preventDefault();
  const nextIndex = event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.length - 1
    : event.key === 'ArrowRight' ? (index + 1) % tabs.length
    : (index - 1 + tabs.length) % tabs.length;
  const target = tabs[nextIndex];
  target.focus();
  target.click();
}

/**
 * Periodically refreshes `Date.now()` while `active` is true so relative
 * countdown labels stay current without re-rendering when idle.
 */
export function useNowTick(active: boolean, intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
  return now;
}
