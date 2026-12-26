import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/utils/format';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Accessible dialog: focus moves inside and is trapped there, Escape and a backdrop click close it,
 * page scroll is locked, and focus returns to the opener on close. Bottom sheet on phones, centred card above.
 *
 * <Modal open onClose title="…" description="…" icon={Lock}> body </Modal>
 * role="alertdialog" for confirmations. `dismissible={false}` while an action is running.
 */
export default function Modal({ open, onClose, title, description, icon: Icon, children, role = 'dialog', dismissible = true, className }) {
  const titleId = useId();
  const descId = useId();
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = dismissible ? onClose : () => {};

  useEffect(() => {
    if (!open) return undefined;
    const lastFocus = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current?.(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const f = [...ref.current.querySelectorAll(FOCUSABLE)];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    // First field if there is one, else the first button (the close button comes last in the header for that reason).
    const raf = requestAnimationFrame(() => {
      if (ref.current && !ref.current.contains(document.activeElement)) {
        (ref.current.querySelector('[autofocus],input:not([disabled])') ?? ref.current.querySelector('button:not([disabled])'))?.focus();
      }
    });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      lastFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-brand-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current?.(); }}>
      <div ref={ref} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descId : undefined}
        className={cn('max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-6 shadow-card-hover sm:rounded-2xl sm:p-8', className)}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            {Icon && <span className="mb-3 grid size-11 place-items-center rounded-xl bg-accent-50 text-accent-600"><Icon className="size-5" /></span>}
            <h2 id={titleId} className="text-xl">{title}</h2>
            {description && <p id={descId} className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          {dismissible && (
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="size-5" /></button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
