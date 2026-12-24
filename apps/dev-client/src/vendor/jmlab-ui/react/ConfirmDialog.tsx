import {useEffect, useRef} from 'react';
import {Button} from './Button.tsx';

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
        <Button autoFocus disabled={busy} onClick={() => dialog.current?.close()}>
          {cancelLabel}
        </Button>
        {secondaryAction ? (
          <Button disabled={busy}
            onClick={() => void secondaryAction.onClick()}>
            {secondaryAction.label}
          </Button>
        ) : null}
        <Button
          variant={danger ? 'danger-solid' : 'primary'}
          disabled={busy}
          onClick={() => void onConfirm()}
        >
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
