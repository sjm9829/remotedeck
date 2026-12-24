import {Button} from './Button.tsx';

interface Props {
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** Centered empty-state panel used when a list or search returns no items. */
export function EmptyState({title, message, actionLabel, onAction}: Props) {
  return (
    <div className="empty-state">
      {title ? <h3 className="empty-state-title">{title}</h3> : null}
      <p className="empty-state-message">{message}</p>
      {actionLabel && onAction ? (
        <Button variant="primary" onClick={onAction}>{actionLabel}</Button>
      ) : null}
    </div>
  );
}
