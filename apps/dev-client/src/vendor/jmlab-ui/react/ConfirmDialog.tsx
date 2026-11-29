import {useEffect, useRef} from 'react';

interface Props {
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** An optional extra middle action. */
  secondaryAction?: {label: string; onClick: () => void | Promise<void>};
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

/** Accessible modal confirmation dialog backed by native `<dialog>`. */
export function ConfirmDialog({
  title,
  message,
  detail,
  confirmLabel,
  cancelLabel = '취소',
  danger = true,
  busy = false,
  secondaryAction,
  onConfirm,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) dialog.current?.close();
      }}
    >
      <h2>{title}</h2>
      <p>{message}</p>
      {detail ? <p className="muted">{detail}</p> : null}
      <div className={`job-actions${secondaryAction ? ' wrap' : ''}`}>
        <button type="button" className="secondary" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>
          {cancelLabel}
        </button>
        {secondaryAction ? (
          <button type="button" className="secondary" disabled={busy}
            onClick={() => void secondaryAction.onClick()}>
            {secondaryAction.label}
          </button>
        ) : null}
        <button
          type="button"
          className={danger ? 'danger' : undefined}
          disabled={busy}
          onClick={() => void onConfirm()}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
