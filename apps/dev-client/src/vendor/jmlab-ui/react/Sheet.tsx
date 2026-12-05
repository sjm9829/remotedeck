import {useEffect, useRef, useState, type ReactNode} from 'react';

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  label?: string;
  id?: string;
  variant?: 'bottom' | 'full' | 'center';
  closeDisabled?: boolean;
  /** 2026-12-05: a node (an icon) or text. The button always carries
   *  aria-label="닫기", so an icon close stays accessible. */
  closeLabel?: ReactNode;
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
  closeLabel = '닫기',
  headerExtra,
  footer,
  className,
  children,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keyboardInset = useKeyboardInset(variant !== 'full');

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      // jsdom (unit tests) has no showModal: the open attribute is the fallback.
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    } else if (!open && element.open) {
      if (typeof element.close === 'function') element.close();
      else element.removeAttribute('open');
    }
  }, [open]);

  const requestClose = () => {
    const element = dialog.current;
    if (!element || closeDisabled) return;
    if (typeof element.close === 'function') element.close();
    else element.removeAttribute('open');
    // The dialog's own close event also reports onClose; consumers are
    // idempotent, and the direct call covers environments without close().
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      id={id}
      className={`ui-sheet ui-sheet--${variant}${className ? ` ${className}` : ''}`}
      aria-label={label ?? title}
      style={keyboardInset > 0 ? {paddingBottom: keyboardInset} : undefined}
      onClose={onClose}
      onCancel={(event) => { if (closeDisabled) event.preventDefault(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !closeDisabled) requestClose(); }}
    >
      {variant === 'bottom' || variant === 'center' ? <div className="ui-sheet-grip" aria-hidden="true" /> : null}
      <header className="ui-sheet-head">
        <h2>{title}</h2>
        <div className="ui-sheet-head-actions">
          {headerExtra}
          <button type="button" className="secondary small ui-sheet-close" aria-label="닫기" disabled={closeDisabled} onClick={requestClose}>
            {closeLabel}
          </button>
        </div>
      </header>
      <div className="ui-sheet-body">{children}</div>
      {footer ? <footer className="ui-sheet-footer">{footer}</footer> : null}
    </dialog>
  );
}
