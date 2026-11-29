// True while the element `ref` points at is at least `min` px wide, measured
// with a ResizeObserver — layout branches follow the element's real width
// instead of the window's. False while there is no element or no
// ResizeObserver. Measured in a layout effect (also before the first paint, so
// the branch never flickers), and the state moves only when the verdict does.
import {useLayoutEffect, useRef, useState} from 'react';

export function useWidthAtLeast(ref: React.RefObject<HTMLElement | null>, min: number): boolean {
  const [wide, setWide] = useState(false);
  const watched = useRef<{el: HTMLElement | null; min: number; observer: ResizeObserver | null}>({el: null, min, observer: null});
  // No dependency list: `ref.current` can appear later (a conditional render
  // path), so every commit checks it — but the observer is only replaced when
  // the element (or the line) changes, so a busy view does not re-measure on
  // each render.
  useLayoutEffect(() => {
    const el = ref.current;
    const current = watched.current;
    if (current.el === el && current.min === min) return;
    current.observer?.disconnect();
    watched.current = {el, min, observer: null};
    if (!el || typeof ResizeObserver !== 'function') { setWide(false); return; }
    const measure = () => {
      const next = el.getBoundingClientRect().width >= min;
      setWide((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    watched.current.observer = observer;
  });
  useLayoutEffect(() => () => { watched.current.observer?.disconnect(); watched.current = {el: null, min, observer: null}; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return wide;
}
