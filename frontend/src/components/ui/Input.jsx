import { forwardRef, useId } from 'react';
import { cn } from '@/utils/format';

export const fieldClass =
  'block w-full rounded-lg border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none';

/** Error or hint line under a field; `id` is referenced by the field's aria-describedby. */
export function FieldMessage({ id, error, hint }) {
  if (error) return <p id={id} role="alert" className="mt-1 text-xs text-danger-600">{error}</p>;
  return hint ? <p id={id} className="mt-1 text-xs text-slate-500">{hint}</p> : null;
}

const Input = forwardRef(function Input({ label, error, hint, className, icon: Icon, required, ...props }, ref) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
          {label}{required && <span aria-hidden className="text-danger-600"> *</span>}
        </label>
      )}
      <div className="relative">
        {Icon && <Icon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />}
        <input
          ref={ref}
          id={id}
          required={required}
          aria-invalid={!!error}
          aria-describedby={error || hint ? msgId : undefined}
          className={cn(fieldClass, Icon && 'pl-9', error && 'border-danger-600 focus:border-danger-600 focus:ring-danger-600/20')}
          {...props}
        />
      </div>
      <FieldMessage id={msgId} error={error} hint={hint} />
    </div>
  );
});
export default Input;
