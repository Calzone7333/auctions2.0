import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/utils/format';

const TONES = {
  success: { cls: 'border-success-600/30', icon: CheckCircle2, iconCls: 'text-success-600' },
  error: { cls: 'border-danger-600/30', icon: AlertCircle, iconCls: 'text-danger-600' },
  info: { cls: 'border-brand-200', icon: Info, iconCls: 'text-brand-600' },
};
const MAX_VISIBLE = 3;
const noop = () => {};
const NO_PROVIDER = { show: noop, success: noop, error: noop, info: noop, dismiss: noop };

const ToastContext = createContext(NO_PROVIDER);

/**
 * Short, non-blocking messages ("Saved", "Couldn't save"). For form problems use FormAlert instead:
 * toasts disappear, so they must never carry the only copy of something the user needs to act on.
 *
 * const toast = useToast(); toast.success('Saved to your properties');
 */
export function ToastProvider({ children, duration = 5000 }) {
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback((message, { tone = 'info', title } = {}) => {
    seq.current += 1;
    const id = seq.current;
    setToasts((t) => [...t, { id, message, tone, title }].slice(-MAX_VISIBLE));
    return id;
  }, []);

  const api = useMemo(() => ({
    show,
    dismiss,
    success: (message, opts) => show(message, { ...opts, tone: 'success' }),
    error: (message, opts) => show(message, { ...opts, tone: 'error' }),
    info: (message, opts) => show(message, { ...opts, tone: 'info' }),
  }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" aria-relevant="additions" className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-0 sm:items-end">
        {toasts.map((t) => <ToastItem key={t.id} toast={t} duration={duration} onDismiss={dismiss} />)}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, duration, onDismiss }) {
  const { cls, icon: Icon, iconCls } = TONES[toast.tone] ?? TONES.info;
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return undefined;
    const t = setTimeout(() => onDismiss(toast.id), duration);
    return () => clearTimeout(t);
  }, [paused, duration, onDismiss, toast.id]);

  return (
    <div role={toast.tone === 'error' ? 'alert' : 'status'} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      className={cn('pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border bg-surface p-3.5 text-sm shadow-card-hover', cls)}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', iconCls)} />
      <div className="min-w-0 flex-1">
        {toast.title && <p className="font-semibold text-brand-950">{toast.title}</p>}
        <p className="text-slate-700">{toast.message}</p>
      </div>
      <button type="button" onClick={() => onDismiss(toast.id)} aria-label="Dismiss" className="-m-1 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X className="size-4" /></button>
    </div>
  );
}

export const useToast = () => useContext(ToastContext);
