import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { PaneNode, PaneSplit } from './pane-tree.js';
import { clampTermSplitRatio, resizeTermSplitWithKey } from './terminal-split.js';

export interface TerminalSplitTreeProps {
  node: PaneNode;
  zoomedPaneId: string | null;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
}

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Stable slot wrapper for one pane. Using an effect instead of an inline callback
 * ref ensures parent re-renders (e.g. 5s metrics polling) never detach the portal
 * host div into the hidden parking container and blur xterm's focused textarea.
 */
function LeafSlot({
  paneId,
  attachSlot,
}: {
  paneId: string;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  useIsoLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    attachSlot(paneId, el);
    return () => attachSlot(paneId, null);
  }, [paneId, attachSlot]);
  return <div className="rd-pane-slot" data-pane-id={paneId} ref={slotRef} />;
}

function SplitBranch({
  split,
  attachSlot,
  onResizeSplit,
}: {
  split: PaneSplit;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; start: number; span: number; startRatio: number } | null>(null);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const span = split.dir === 'horizontal' ? (rect?.width ?? 0) : (rect?.height ?? 0);
    if (!span) return;
    dragRef.current = {
      pointerId: event.pointerId,
      start: split.dir === 'horizontal' ? event.clientX : event.clientY,
      span,
      startRatio: split.ratio,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = (split.dir === 'horizontal' ? event.clientX : event.clientY) - drag.start;
    onResizeSplit(split.id, clampTermSplitRatio(drag.startRatio + delta / drag.span));
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = resizeTermSplitWithKey(split.ratio, event.key, split.dir);
    if (next !== split.ratio) {
      event.preventDefault();
      onResizeSplit(split.id, next);
    }
  };

  return <div className="rd-term-split" data-split={split.dir} ref={containerRef}>
    <div className="rd-term-split-branch" style={{ flexGrow: split.ratio, flexBasis: 0 }}>
      <TreeNode node={split.a} attachSlot={attachSlot} onResizeSplit={onResizeSplit} />
    </div>
    <div
      className="rd-term-split-divider"
      role="separator"
      aria-label="터미널 분할 비율"
      aria-orientation={split.dir === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={Math.round(split.ratio * 100)}
      tabIndex={0}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    />
    <div className="rd-term-split-branch" style={{ flexGrow: 1 - split.ratio, flexBasis: 0 }}>
      <TreeNode node={split.b} attachSlot={attachSlot} onResizeSplit={onResizeSplit} />
    </div>
  </div>;
}

function TreeNode({
  node,
  attachSlot,
  onResizeSplit,
}: {
  node: PaneNode;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
}) {
  if (node.kind === 'leaf') {
    return <LeafSlot key={node.paneId} paneId={node.paneId} attachSlot={attachSlot} />;
  }
  return <SplitBranch key={node.id} split={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} />;
}

/** Pure layout tree for N-pane terminal tiling; actual terminal instances stay flat via portals. */
export function TerminalSplitTree({ node, zoomedPaneId, attachSlot, onResizeSplit }: TerminalSplitTreeProps) {
  if (zoomedPaneId !== null) {
    return <div className="rd-term-split" data-split="zoom">
      <LeafSlot key={`zoom:${zoomedPaneId}`} paneId={zoomedPaneId} attachSlot={attachSlot} />
    </div>;
  }
  return <div className="rd-term-split" data-split={node.kind === 'leaf' ? 'none' : node.dir}>
    <TreeNode node={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} />
  </div>;
}
