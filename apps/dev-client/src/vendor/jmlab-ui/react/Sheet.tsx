import {useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode} from 'react';
import {Icon} from './Icon.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  label?: string;
  id?: string;
  variant?: 'bottom' | 'full' | 'center';
  closeDisabled?: boolean;
  /** 2026-12-05: a node (an icon) or text. An icon close carries
   *  aria-label="닫기". 2026-12-25: a text close is named by its own text,
   *  so "취소" is announced as 취소. */
  closeLabel?: ReactNode;
  /** 2026-12-16: omit the header close icon (the phone page switcher closes
   *  by tapping outside or dragging down). */
  showClose?: boolean;
  /** 2026-12-17: omit the title header entirely (the phone model sheet is
   *  dismissed only by tapping outside or dragging down). */
  showHeader?: boolean;
  /** 2026-12-16: drag the grip or header down to dismiss a bottom sheet. */
  dragToClose?: boolean;
  /** 2026-12-16: 'dialog' focuses the sheet container itself instead of the
   *  first control, so a header icon does not open with a focus ring. */
  initialFocus?: 'first' | 'dialog';
  headerExtra?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** How many pixels the keyboard covers, via visualViewport (0 when hidden). */
function useKeyboardInset(enabled: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
    };
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    update();
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [enabled]);
  return inset;
}

/**
 * Shared modal sheet backed by native `<dialog>`: a bottom sheet, a full
 * screen, or a centered card (see .ui-sheet--* in primitives.css). Apps style
 * only their inner content.
 */
export function Sheet({
  open,
  onClose,
  title,
  label,
  id,
  variant = 'bottom',
  closeDisabled = false,
  closeLabel,
  showClose = true,
  showHeader = true,
  dragToClose = false,
  initialFocus = 'first',
  headerExtra,
  footer,
  className,
  children,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keyboardInset = useKeyboardInset(variant !== 'full');
  const drag = useRef<{pointerId: number; startY: number; lastY: number; startedAt: number; element: HTMLElement} | null>(null);
  const touchDrag = useRef<{identifier: number; startX: number; startY: number; lastY: number; startedAt: number; dragging: boolean} | null>(null);
  const closeTimer = useRef<number | null>(null);
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeDisabledRef = useRef(closeDisabled);
  closeDisabledRef.current = closeDisabled;
  const draggable = dragToClose && variant !== 'full';
  const animatedClose = draggable && variant === 'bottom';

  const resetDrag = () => {
    const element = dialog.current;
    if (element) {
      element.style.transform = '';
      element.style.transition = '';
    }
    drag.current = null;
    touchDrag.current = null;
  };

  const finishClose = () => {
    const element = dialog.current;
    if (!element) return;
    closing.current = false;
    if (typeof element.close === 'function') element.close();
    else element.removeAttribute('open');
    // The dialog's own close event also reports onClose; consumers are
    // idempotent, and the direct call covers environments without close().
    onCloseRef.current();
  };

  const animateClose = () => {
    const element = dialog.current;
    if (!element || closing.current) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animatedClose || reduced || typeof element.close !== 'function') {
      finishClose();
      return;
    }
    closing.current = true;
    drag.current = null;
    touchDrag.current = null;
    element.style.transition = 'transform 200ms var(--ease)';
    element.style.transform = 'translateY(100%)';
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      finishClose();
    }, 200);
  };

  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!draggable || closing.current || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button, a, input, textarea, select')) return;
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      startedAt: performance.now(),
      element: event.currentTarget,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    state.lastY = event.clientY;
    const delta = event.clientY - state.startY;
    if (dialog.current) dialog.current.style.transform = delta > 0 ? `translateY(${delta}px)` : '';
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    try { state.element.releasePointerCapture?.(event.pointerId); } catch { /* already released */ }
    const delta = Math.max(0, state.lastY - state.startY);
    const elapsed = Math.max(1, performance.now() - state.startedAt);
    drag.current = null;
    if (delta < 96 && !(delta >= 28 && delta / elapsed >= 0.6)) {
      resetDrag();
      return;
    }
    animateClose();
  };

  const dragHandlers = draggable
    ? {onPointerDown: startDrag, onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag}
    : {};

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      closing.current = false;
      resetDrag();
      // jsdom (unit tests) has no showModal: the open attribute is the fallback.
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
      if (initialFocus === 'dialog') element.focus();
    } else if (!open && element.open) {
      if (typeof element.close === 'function') element.close();
      else element.removeAttribute('open');
    }
  }, [open, initialFocus]);

  useEffect(() => () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);

  // 2026-12-17: swiping the sheet body down dismisses it from the top of the
  // scroll area. The grip/header keep pointer capture for mouse drags above.
  useEffect(() => {
    const element = dialog.current;
    if (!element || !draggable) return;
    const findTouch = (list: TouchList, identifier: number) => {
      for (let i = 0; i < list.length; i += 1) if (list[i].identifier === identifier) return list[i];
      return null;
    };
    const onStart = (event: TouchEvent) => {
      if (closing.current || closeDisabledRef.current || !element.open) return;
      const target = event.target as HTMLElement | null;
      if (!target || target === element) return;
      if (target.closest('.ui-sheet-grip, .ui-sheet-head')) return;
      const body = element.querySelector('.ui-sheet-body') as HTMLElement | null;
      if (body && body.scrollTop > 0) return;
      const touch = event.touches[0];
      if (!touch) return;
      touchDrag.current = {
        identifier: touch.identifier, startX: touch.clientX, startY: touch.clientY,
        lastY: touch.clientY, startedAt: performance.now(), dragging: false,
      };
    };
    const onMove = (event: TouchEvent) => {
      const state = touchDrag.current;
      if (!state) return;
      const touch = findTouch(event.touches, state.identifier);
      if (!touch) return;
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;
      state.lastY = touch.clientY;
      if (!state.dragging) {
        if (dy <= 0 && dx <= 0) return;
        if (Math.abs(dx) > Math.abs(dy)) { touchDrag.current = null; return; }
        if (dy < 8) return;
        state.dragging = true;
      }
      event.preventDefault();
      element.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    };
    const onEnd = () => {
      const state = touchDrag.current;
      if (!state) return;
      touchDrag.current = null;
      if (!state.dragging) return;
      const delta = Math.max(0, state.lastY - state.startY);
      const elapsed = Math.max(1, performance.now() - state.startedAt);
      if (delta < 96 && !(delta >= 28 && delta / elapsed >= 0.6)) {
        resetDrag();
        return;
      }
      animateClose();
    };
    element.addEventListener('touchstart', onStart, {passive: true});
    element.addEventListener('touchmove', onMove, {passive: false});
    element.addEventListener('touchend', onEnd);
    element.addEventListener('touchcancel', onEnd);
    return () => {
      element.removeEventListener('touchstart', onStart);
      element.removeEventListener('touchmove', onMove);
      element.removeEventListener('touchend', onEnd);
      element.removeEventListener('touchcancel', onEnd);
    };
  }, [draggable, variant]);

  const requestClose = () => {
    const element = dialog.current;
    if (!element || closeDisabled || closing.current) return;
    if (animatedClose) {
      animateClose();
      return;
    }
    if (typeof element.close === 'function') element.close();
    else element.removeAttribute('open');
    onCloseRef.current();
  };

  return (
    <dialog
      ref={dialog}
      id={id}
      className={`ui-sheet ui-sheet--${variant}${draggable ? ' ui-sheet--draggable' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label ?? title}
      tabIndex={initialFocus === 'dialog' ? -1 : undefined}
      style={keyboardInset > 0 ? {paddingBottom: keyboardInset} : undefined}
      onClose={onClose}
      onCancel={(event) => {
        if (closeDisabled) event.preventDefault();
        else if (animatedClose) { event.preventDefault(); animateClose(); }
      }}
      onClick={(event) => { if (event.target === event.currentTarget && !closeDisabled) requestClose(); }}
    >
      {variant === 'bottom' || variant === 'center' ? <div className="ui-sheet-grip" aria-hidden="true" {...dragHandlers} /> : null}
      {showHeader ? (
        <header className="ui-sheet-head" {...dragHandlers}>
          <h2>{title}</h2>
          <div className="ui-sheet-head-actions">
            {headerExtra}
            {showClose ? (
              <button type="button" className={`secondary small ui-sheet-close${closeLabel ? '' : ' icon-only'}`}
                aria-label={typeof closeLabel === 'string' ? closeLabel : '닫기'} title={closeLabel ? undefined : '닫기'} disabled={closeDisabled} onClick={requestClose}>
                {closeLabel ?? <Icon name="close" />}
              </button>
            ) : null}
          </div>
        </header>
      ) : null}
      <div className="ui-sheet-body">{children}</div>
      {footer ? <footer className="ui-sheet-footer">{footer}</footer> : null}
    </dialog>
  );
}
