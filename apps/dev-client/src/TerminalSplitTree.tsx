import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { detectDropEdge, type DropEdge, type PaneNode, type PaneSplit } from './pane-tree.js';
import { clampTermSplitRatio, resizeTermSplitWithKey } from './terminal-split.js';

export const HOST_DRAG_MIME = 'text/x-remotedeck-host';

export interface TerminalSplitTreeProps {
  node: PaneNode;
  zoomedPaneId: string | null;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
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
  onDropHost,
}: {
  paneId: string;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [dropEdge, setDropEdge] = useState<DropEdge | null>(null);
  useIsoLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    attachSlot(paneId, el);
    return () => attachSlot(paneId, null);
  }, [paneId, attachSlot]);

  const carriesHost = (event: ReactDragEvent<HTMLDivElement>) =>
    Boolean(onDropHost) && Array.from(event.dataTransfer?.types ?? []).includes(HOST_DRAG_MIME);

  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!carriesHost(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const edge = detectDropEdge((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    setDropEdge((current) => (current === edge ? current : edge));
  };

  const onDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropEdge(null);
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!onDropHost) return;
    const hostId = event.dataTransfer?.getData(HOST_DRAG_MIME);
    if (!hostId) { setDropEdge(null); return; }
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const edge = rect.width && rect.height
      ? detectDropEdge((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
      : (dropEdge ?? 'right');
    setDropEdge(null);
    onDropHost(paneId, hostId, edge);
  };

  return <div className="rd-pane-slot" data-pane-id={paneId} ref={slotRef} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
    {dropEdge && <div className="rd-pane-drop-preview" data-edge={dropEdge} aria-hidden="true" />}
  </div>;
}

function SplitBranch({
  split,
  attachSlot,
  onResizeSplit,
  onDropHost,
}: {
  split: PaneSplit;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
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
      <TreeNode node={split.a} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} />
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
      <TreeNode node={split.b} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} />
    </div>
  </div>;
}

function TreeNode({
  node,
  attachSlot,
  onResizeSplit,
  onDropHost,
}: {
  node: PaneNode;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
}) {
  if (node.kind === 'leaf') {
    return <LeafSlot key={node.paneId} paneId={node.paneId} attachSlot={attachSlot} onDropHost={onDropHost} />;
  }
  return <SplitBranch key={node.id} split={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} />;
}

/** Pure layout tree for N-pane terminal tiling; actual terminal instances stay flat via portals. */
export function TerminalSplitTree({ node, zoomedPaneId, attachSlot, onResizeSplit, onDropHost }: TerminalSplitTreeProps) {
  if (zoomedPaneId !== null) {
    return <div className="rd-term-split" data-split="zoom">
      <LeafSlot key={`zoom:${zoomedPaneId}`} paneId={zoomedPaneId} attachSlot={attachSlot} onDropHost={onDropHost} />
    </div>;
  }
  return <div className="rd-term-split" data-split={node.kind === 'leaf' ? 'none' : node.dir}>
    <TreeNode node={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} />
  </div>;
}
