import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {Icon} from './Icon.tsx';

export interface ActionMenuItem {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface Props {
  label?: string;
  items: ActionMenuItem[];
  disabled?: boolean;
  /** Optional button content; the default is the compact `⋯` icon. */
  trigger?: ReactNode;
  /** Extra classes for the trigger button (for example a header text button). */
  triggerClassName?: string;
}

/** Accessible popup menu so cards and table rows expose one primary action cleanly. */
export function ActionMenu({label = '추가 작업', items, disabled = false, trigger, triggerClassName = ''}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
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

  if (!items.length) return null;

  return (
    <div className="action-menu" ref={rootRef}>
      <button
        type="button"
        className={`secondary small action-menu-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
      >
        {trigger ?? <Icon name="more" />}
      </button>
      {open ? (
        <div id={menuId} className="action-menu-list" role="menu" aria-label={label}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`action-menu-item${item.danger ? ' danger-item' : ''}`}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
