import {useEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {MASTER_DETAIL_SPLIT_MIN} from './breakpoints.ts';
import {useWidthAtLeast} from './useWidthAtLeast.ts';
import {clampSplit, clearSplit, readSplit, writeSplit} from './splitSize.ts';
import {Icon} from './Icon.tsx';

interface Props {
  master: ReactNode;
  detail?: ReactNode;
  detailLabel?: string;
  className?: string;
  /** 2026-11-26: bump when the user picks an item; below the split line (the container's own width, 2026-11-27) the detail pane then scrolls into view (never on initial load or background refresh). */
  detailScrollSeq?: number;
  /** 2026-11-28: when set (e.g. "mail"), the split gains a draggable separator whose master width is persisted under wb.split.<key>. */
  resizeKey?: string;
}

const HANDLE = 8;
const MIN_MASTER = 280;
const MIN_DETAIL = 320;
const KEY_STEP = 24;

/** The default master share of the resizable grid (1.35fr of 1.35fr + 1fr, minus the handle). */
function defaultMasterWidth(containerPx: number): number {
  return Math.round(((containerPx - HANDLE) * 1.35) / 2.35);
}

/** Responsive two-column master-detail container for operational lists and inspectors/editors. */
export function MasterDetail({master, detail, detailLabel = '상세', className = '', detailScrollSeq = 0, resizeKey}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const wide = useWidthAtLeast(rootRef, MASTER_DETAIL_SPLIT_MIN);
  const masterRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const lastSeenSeq = useRef(detailScrollSeq);
  const [masterWidth, setMasterWidth] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [resizing, setResizing] = useState(false);
  const widthRef = useRef<number | null>(null);
  const dragRef = useRef<{startX: number; startWidth: number} | null>(null);

  const resizable = resizeKey !== undefined && wide && detail !== undefined;

  const applyWidth = (px: number | null, persist: boolean) => {
    widthRef.current = px;
    setMasterWidth(px);
    if (persist && resizeKey !== undefined && px !== null) writeSplit(resizeKey, px);
  };

  // Restore the stored width once, then keep it valid while the container resizes.
  useEffect(() => {
    if (resizeKey === undefined) return;
    const stored = readSplit(resizeKey);
    widthRef.current = stored;
    setMasterWidth(stored);
    const el = rootRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      const width = el.getBoundingClientRect().width;
      setContainerWidth(width);
      setMasterWidth((prev) => {
        if (prev === null) return prev;
        const next = clampSplit(prev, width, {minMaster: MIN_MASTER, minDetail: MIN_DETAIL, handle: HANDLE});
        if (next !== prev) widthRef.current = next;
        return next;
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [resizeKey]);

  // On a portrait tablet or phone the detail pane sits below the list: a user
  // selection scrolls to it. A sequence number (not selection equality) keeps
  // the very first render and background refreshes from jumping.
  useEffect(() => {
    if (detailScrollSeq === 0 || detailScrollSeq === lastSeenSeq.current) return;
    lastSeenSeq.current = detailScrollSeq;
    if (!detail) return;
    // 2026-11-29: a split inspector scrolls itself; a new selection starts at its top.
    if (wide) {
      detailRef.current?.scrollTo({top: 0});
      return;
    }
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'}));
  }, [wide, detailScrollSeq, detail]);

  const containerPx = () => rootRef.current?.getBoundingClientRect().width ?? 0;

  const onHandlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!resizable) return;
    event.preventDefault();
    const startWidth = masterRef.current?.getBoundingClientRect().width ?? 0;
    dragRef.current = {startX: event.clientX, startWidth};
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  };

  const onHandlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !resizable) return;
    const next = clampSplit(drag.startWidth + (event.clientX - drag.startX), containerPx(),
      {minMaster: MIN_MASTER, minDetail: MIN_DETAIL, handle: HANDLE});
    applyWidth(next, false);
  };

  const onHandlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setResizing(false);
    if (resizable && resizeKey !== undefined && widthRef.current !== null) {
      writeSplit(resizeKey, widthRef.current);
    }
  };

  const onHandleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!resizable) return;
    const container = containerPx();
    const current = widthRef.current ?? defaultMasterWidth(container);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? -KEY_STEP : KEY_STEP;
      applyWidth(clampSplit(current + delta, container, {minMaster: MIN_MASTER, minDetail: MIN_DETAIL, handle: HANDLE}), true);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : container;
      applyWidth(clampSplit(target, container, {minMaster: MIN_MASTER, minDetail: MIN_DETAIL, handle: HANDLE}), true);
    }
  };

  const onHandleDoubleClick = () => {
    if (!resizable || resizeKey === undefined) return;
    clearSplit(resizeKey);
    applyWidth(null, false);
  };

  const style = (resizable && masterWidth !== null ? {'--md-master': `${masterWidth}px`} : undefined) as CSSProperties | undefined;

  return (
    <div ref={rootRef}
      className={`master-detail${detail ? ' has-detail' : ''}${wide ? ' is-split' : ''}${resizable ? ' is-resizable' : ''}${resizing ? ' is-resizing' : ''} ${className}`.trim()}
      style={style}>
      <div className="master-pane" ref={masterRef}>{master}</div>
      {resizable ? (
        <div role="separator" aria-orientation="vertical" aria-label="목록과 본문 크기 조절" tabIndex={0}
          aria-valuemin={MIN_MASTER}
          aria-valuemax={Math.max(0, Math.round(containerWidth - MIN_DETAIL - HANDLE))}
          aria-valuenow={masterWidth ?? defaultMasterWidth(containerWidth)}
          className="master-detail-handle"
          onPointerDown={onHandlePointerDown} onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp} onLostPointerCapture={onHandlePointerUp}
          onKeyDown={onHandleKeyDown} onDoubleClick={onHandleDoubleClick} />
      ) : null}
      {detail ? (
        <aside className="detail-pane" aria-label={detailLabel} ref={detailRef}>
          {!wide ? (
            <div className="detail-pane-bar">
              <button type="button" className="secondary small detail-pane-back"
                onClick={() => masterRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'})}><Icon name="up" />목록으로</button>
            </div>
          ) : null}
          {detail}
        </aside>
      ) : null}
    </div>
  );
}
