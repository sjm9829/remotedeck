// 3-16-6: a short confirmation at the bottom of the screen after an action
// (보내기, 승인, 거절, 저장). A success clears itself after ~2.5 s; a failure
// stays red much longer so it is still there when the user looks back.
import {useEffect, useState} from 'react';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  action?: ToastAction;
}

type Listener = (toasts: Toast[]) => void;
let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of [...listeners]) listener([...toasts]);
}

function dismiss(id: number) {
  toasts = toasts.filter((item) => item.id !== id);
  const timer = timers.get(id);
  if (timer) { clearTimeout(timer); timers.delete(id); }
  emit();
}

export function toast(text: string, tone: 'ok' | 'error' = 'ok', action?: ToastAction): number {
  const id = nextId += 1;
  toasts = [...toasts.slice(-2), {id, text, tone, action}];
  emit();
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  const duration = tone === 'error' ? 15_000 : action ? 5_000 : 2_500;
  timers.set(id, setTimeout(() => dismiss(id), duration));
  return id;
}

export function dismissToast(id: number) {
  dismiss(id);
}

export function ToastHost() {
  const [current, setCurrent] = useState<Toast[]>(toasts);
  useEffect(() => {
    const listener: Listener = setCurrent;
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  return (
    <div className="toast-host" aria-live="polite">
      {current.map((item) => (
        <p key={item.id} className={`toast ${item.tone}`} role="status">
          <span>{item.text}</span>
          {item.action ? (
            <button type="button" className="toast-action" onClick={() => { item.action!.onClick(); dismiss(item.id); }}>
              {item.action.label}
            </button>
          ) : null}
        </p>
      ))}
    </div>
  );
}
