import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { detectDropZone, type DropEdge, type DropZone, type PaneNode, type PaneSplit } from './pane-tree.js';
import { clampTermSplitRatio, resizeTermSplitWithKey } from './terminal-split.js';

export const HOST_DRAG_MIME = 'text/x-remotedeck-host';
export const PANE_DRAG_MIME = 'text/x-remotedeck-pane';

export interface TerminalSplitTreeProps {
  node: PaneNode;
  zoomedPaneId: string | null;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
  onDropPane?: (sourcePaneId: string, targetPaneId: string, zone: DropZone) => void;
}

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Stable slot wrapper for one pane.
 * - Attaches the portal host div via layout effect so parent re-renders never
 *   detach it and blur xterm.
 * - Uses native DOM drag listeners (not React synthetic events) because the
 *   terminal content inside the slot is rendered via createPortal, whose React
 *   events bubble to the portal's React parent rather than this DOM ancestor.
 */
function LeafSlot({
  paneId,
  attachSlot,
  onDropHost,
  onDropPane,
}: {
  paneId: string;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
  onDropPane?: (sourcePaneId: string, targetPaneId: string, zone: DropZone) => void;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);
  const onDropHostRef = useRef(onDropHost);
  onDropHostRef.current = onDropHost;
  const onDropPaneRef = useRef(onDropPane);
  onDropPaneRef.current = onDropPane;
  const dropZoneRef = useRef<DropZone | null>(null);
  dropZoneRef.current = dropZone;

  useIsoLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    attachSlot(paneId, el);
    return () => attachSlot(paneId, null);
  }, [paneId, attachSlot]);

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    const carried = (event: DragEvent) => {
      const types = Array.from(event.dataTransfer?.types ?? []);
      return {
        pane: Boolean(onDropPaneRef.current) && types.includes(PANE_DRAG_MIME),
        host: Boolean(onDropHostRef.current) && types.includes(HOST_DRAG_MIME),
      };
    };

    const onDragOver = (event: DragEvent) => {
      const drag = carried(event);
      if (!drag.pane && !drag.host) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = drag.pane ? 'move' : 'copy';
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const zone = detectDropZone((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, drag.pane);
      setDropZone((current) => (current === zone ? current : zone));
    };

    const onDragLeave = (event: DragEvent) => {
      if (!el.contains(event.relatedTarget as Node | null)) setDropZone(null);
    };

    const onDrop = (event: DragEvent) => {
      const paneSourceId = event.dataTransfer?.getData(PANE_DRAG_MIME);
      if (paneSourceId && onDropPaneRef.current) {
        event.preventDefault();
        event.stopPropagation();
        const rect = el.getBoundingClientRect();
        const zone = rect.width && rect.height
          ? detectDropZone((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, true)
          : (dropZoneRef.current ?? 'center');
        setDropZone(null);
        if (paneSourceId !== paneId) onDropPaneRef.current(paneSourceId, paneId, zone);
        return;
      }
      if (!onDropHostRef.current) return;
      const hostId = event.dataTransfer?.getData(HOST_DRAG_MIME);
      if (!hostId) { setDropZone(null); return; }
      event.preventDefault();
      event.stopPropagation();
      const rect = el.getBoundingClientRect();
      const zone = rect.width && rect.height
        ? detectDropZone((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, false)
        : (dropZoneRef.current ?? 'right');
      setDropZone(null);
      onDropHostRef.current(paneId, hostId, zone as DropEdge);
    };

    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);
    return () => {
      el.removeEventListener('dragover', onDragOver);
      el.removeEventListener('dragleave', onDragLeave);
      el.removeEventListener('drop', onDrop);
    };
  }, [paneId]);

  return <div className="rd-pane-slot" data-pane-id={paneId} ref={slotRef}>
    {dropZone && <div className="rd-pane-drop-preview" data-edge={dropZone} aria-hidden="true" />}
  </div>;
}

function SplitBranch({
  split,
  attachSlot,
  onResizeSplit,
  onDropHost,
  onDropPane,
}: {
  split: PaneSplit;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
  onDropPane?: (sourcePaneId: string, targetPaneId: string, zone: DropZone) => void;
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
      <TreeNode node={split.a} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} onDropPane={onDropPane} />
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
      <TreeNode node={split.b} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} onDropPane={onDropPane} />
    </div>
  </div>;
}

function TreeNode({
  node,
  attachSlot,
  onResizeSplit,
  onDropHost,
  onDropPane,
}: {
  node: PaneNode;
  attachSlot: (paneId: string, slotEl: HTMLDivElement | null) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onDropHost?: (targetPaneId: string, hostId: string, edge: DropEdge) => void;
  onDropPane?: (sourcePaneId: string, targetPaneId: string, zone: DropZone) => void;
}) {
  if (node.kind === 'leaf') {
    return <LeafSlot key={node.paneId} paneId={node.paneId} attachSlot={attachSlot} onDropHost={onDropHost} onDropPane={onDropPane} />;
  }
  return <SplitBranch key={node.id} split={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} onDropPane={onDropPane} />;
}

/** Pure layout tree for N-pane terminal tiling; actual terminal instances stay flat via portals. */
export function TerminalSplitTree({ node, zoomedPaneId, attachSlot, onResizeSplit, onDropHost, onDropPane }: TerminalSplitTreeProps) {
  if (zoomedPaneId !== null) {
    return <div className="rd-term-split" data-split="zoom">
      <LeafSlot key={`zoom:${zoomedPaneId}`} paneId={zoomedPaneId} attachSlot={attachSlot} onDropHost={onDropHost} onDropPane={onDropPane} />
    </div>;
  }
  return <div className="rd-term-split" data-split={node.kind === 'leaf' ? 'none' : node.dir}>
    <TreeNode node={node} attachSlot={attachSlot} onResizeSplit={onResizeSplit} onDropHost={onDropHost} onDropPane={onDropPane} />
  </div>;
}
