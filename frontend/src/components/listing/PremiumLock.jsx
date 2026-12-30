import { Lock } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/utils/format';

/** Widths of the grey bars behind the message. They are decoration: the real text is never sent to this page. */
const BARS = ['w-full', 'w-11/12', 'w-10/12', 'w-full', 'w-9/12', 'w-11/12', 'w-7/12'];

/**
 * Shown in place of Premium content. `blurred` puts blurred placeholder lines behind the message; without it there is
 * only the message. Visitors can register or log in; signed-in Free members go straight to the plans.
 */
export default function PremiumLock({ title, children, blurred = false, busy = false, signedOut, onPlans, onLogin, onRegister }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-surface-2">
      {blurred && (
        <div aria-hidden="true" data-testid="locked-placeholder" className="pointer-events-none absolute inset-0 space-y-3.5 p-6 blur-[4px] select-none">
          {BARS.map((w, i) => <div key={i} className={cn('h-3 rounded-full bg-slate-400', w)} />)}
        </div>
      )}
      <div className={cn('relative flex flex-col items-center px-5 text-center', blurred ? 'bg-[radial-gradient(ellipse_at_center,var(--color-surface-2)_40%,transparent_85%)] py-9' : 'py-7')}>
        <span className="grid size-11 place-items-center rounded-full bg-accent-100 text-accent-700"><Lock className="size-5" /></span>
        <p className="mt-3 font-semibold text-brand-950">{busy ? 'Opening…' : title}</p>
        {children && !busy && <p className="mt-1 max-w-md text-sm text-slate-600">{children}</p>}
        {!busy && (
          <div className="mt-4 flex flex-wrap justify-center gap-2.5">
            {signedOut ? (
              <>
                <Button size="sm" variant="accent" onClick={onRegister}>Register to unlock</Button>
                <Button size="sm" variant="outline" onClick={onLogin}>I have an account</Button>
              </>
            ) : <Button size="sm" variant="accent" onClick={onPlans}>Upgrade to Premium</Button>}
          </div>
        )}
      </div>
    </div>
  );
}
