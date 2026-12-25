import { forwardRef, useId } from 'react';
import { FieldMessage } from './Input';

/** Checkbox with a rich label (`children`) and an error line. */
const Checkbox = forwardRef(function Checkbox({ error, className, children, ...props }, ref) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div className={className}>
      <div className="flex items-start gap-2.5">
        <input
          ref={ref}
          id={id}
          type="checkbox"
          aria-invalid={!!error}
          aria-describedby={error ? msgId : undefined}
          className="mt-0.5 size-4 shrink-0 rounded border-slate-300 accent-brand-700"
          {...props}
        />
        <label htmlFor={id} className="text-sm text-slate-600">{children}</label>
      </div>
      <FieldMessage id={msgId} error={error} />
    </div>
  );
});
export default Checkbox;
