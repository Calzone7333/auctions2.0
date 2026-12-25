import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/utils/format';
import { FieldMessage, fieldClass } from './Input';

export default function Select({ label, options = [], className, error, hint, required, ...props }) {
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
        <select id={id} required={required} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? msgId : undefined}
          className={cn(fieldClass, 'appearance-none pr-9', error && 'border-danger-600 focus:border-danger-600 focus:ring-danger-600/20')} {...props}>
          {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-slate-400" />
      </div>
      <FieldMessage id={msgId} error={error} hint={hint} />
    </div>
  );
}
