import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/utils/format';

const TONES = {
  error: { cls: 'border-danger-600/30 bg-danger-50 text-danger-600', icon: AlertCircle },
  warning: { cls: 'border-warning-600/30 bg-warning-50 text-warning-600', icon: TriangleAlert },
  success: { cls: 'border-success-600/30 bg-success-50 text-success-600', icon: CheckCircle2 },
  info: { cls: 'border-brand-200 bg-brand-50 text-brand-700', icon: Info },
};

/** Form-level message. Errors use role="alert" so screen readers announce them immediately. */
export default function FormAlert({ tone = 'error', title, children, className }) {
  const { cls, icon: Icon } = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-lg border p-3.5 text-sm', cls, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-slate-700">{children}</div>}
      </div>
    </div>
  );
}
