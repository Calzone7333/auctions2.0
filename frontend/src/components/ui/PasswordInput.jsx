import { forwardRef, useId, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { cn } from '@/utils/format';
import { fieldClass, FieldMessage } from './Input';

/** Password field with a show/hide toggle. `children` renders below the field (e.g. a strength meter). */
const PasswordInput = forwardRef(function PasswordInput({ label, error, hint, className, required, children, ...props }, ref) {
  const id = useId();
  const msgId = `${id}-msg`;
  const [visible, setVisible] = useState(false);
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
          {label}{required && <span aria-hidden className="text-danger-600"> *</span>}
        </label>
      )}
      <div className="relative">
        <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={ref}
          id={id}
          type={visible ? 'text' : 'password'}
          required={required}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby={error || hint ? msgId : undefined}
          className={cn(fieldClass, 'pr-11 pl-9', error && 'border-danger-600 focus:border-danger-600 focus:ring-danger-600/20')}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          aria-controls={id}
          className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <FieldMessage id={msgId} error={error} hint={hint} />
      {children}
    </div>
  );
});
export default PasswordInput;
