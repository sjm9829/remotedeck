import {useEffect, useId, useRef, useState, type ReactNode} from 'react';

interface Props {
  label?: string;
  children: ReactNode;
}

/** Compact `?` button toggling a contextual help card so daily views stay uncluttered. */
export function HelpPopover({label = '도움말', children}: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="help-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className="secondary small help-popover-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        onClick={() => setOpen((prev) => !prev)}
      >
        ?
      </button>
      {open ? (
        <div id={cardId} className="help-popover-card" role="dialog" aria-label={label}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
