import { Check, Circle } from 'lucide-react';
import { cn } from '@/utils/format';
import { passwordChecks, passwordStrength } from '@/utils/authValidation';

const BAR = ['bg-slate-200', 'bg-danger-600', 'bg-warning-600', 'bg-brand-500', 'bg-success-600'];
const TEXT = ['text-slate-500', 'text-danger-600', 'text-warning-600', 'text-brand-600', 'text-success-600'];

/** Strength bar + requirement checklist. Guidance only; the server enforces the policy. */
export default function PasswordStrengthMeter({ password, context }) {
  const { score, label } = passwordStrength(password, context);
  const checks = passwordChecks(password, context);
  return (
    <div className="mt-2">
      <div className="flex items-center gap-3">
        <div className="grid flex-1 grid-cols-4 gap-1" aria-hidden>
          {[1, 2, 3, 4].map((i) => (
            <span key={i} className={cn('h-1.5 rounded-full transition-colors', i <= score ? BAR[score] : 'bg-slate-200')} />
          ))}
        </div>
        <span className={cn('w-14 text-right text-xs font-medium', TEXT[score])} aria-live="polite">
          {label && <><span className="sr-only">Password strength: </span>{label}</>}
        </span>
      </div>
      <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        {checks.map((c) => (
          <li key={c.id} className={cn('flex items-center gap-1.5', c.ok ? 'text-success-600' : 'text-slate-500')}>
            {c.ok ? <Check className="size-3.5 shrink-0" /> : <Circle className="size-3 shrink-0" />}
            <span>{c.label}<span className="sr-only">{c.ok ? ' (met)' : ' (not met)'}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
