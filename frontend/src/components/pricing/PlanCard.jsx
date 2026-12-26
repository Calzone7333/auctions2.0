import { Check, ArrowRight, Sparkles } from 'lucide-react';
import { PATHS } from '@/config/site';
import { formatINR, cn } from '@/utils/format';
import Button from '@/components/ui/Button';

/**
 * One subscription plan (shape: planView() in config/pricing.js). Data-only: no prices or features in here.
 * A plan without a confirmed price (price: null) shows "Price on request".
 * `includes` = feature list to show (omit on compact previews). `cta` = { label, to }.
 */
export default function PlanCard({ plan, includes, cta, compact, current }) {
  const highlight = plan.bestValue;
  return (
    <div className={cn(
      'relative flex h-full flex-col rounded-card border bg-surface p-6 shadow-card lift',
      highlight ? 'border-accent-400 ring-1 ring-accent-400/60' : 'border-line',
    )}>
      {highlight && (
        <span className="absolute -top-3 left-6 inline-flex items-center gap-1 rounded-full bg-accent-400 px-3 py-1 text-xs font-semibold text-[#0a1a31] shadow-sm">
          <Sparkles className="size-3.5" />Best value
        </span>
      )}
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg">{plan.name}</h3>
        <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-slate-600">{plan.durationLabel}</span>
      </div>
      {!compact && plan.description && <p className="mt-1.5 text-sm text-slate-600">{plan.description}</p>}
      {plan.price != null ? (
        <>
          <p className="mt-5 flex items-baseline gap-1.5">
            <span className="text-4xl font-semibold tracking-tight text-brand-950 tabular-nums">{formatINR(plan.price)}</span>
            <span className="text-sm text-slate-500">/ {plan.durationLabel}</span>
          </p>
          {plan.months > 1 && <p className="mt-1 text-sm text-slate-500">Works out to {formatINR(plan.perMonth)} a month</p>}
        </>
      ) : (
        // No confirmed rate: never show a placeholder amount.
        <p className="mt-5 text-2xl font-semibold tracking-tight text-brand-950">Price on request</p>
      )}
      {includes && (
        <ul className="mt-6 flex-1 space-y-2.5 border-t border-line pt-5 text-sm text-slate-700">
          {includes.map((f) => <li key={f} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success-600" />{f}</li>)}
        </ul>
      )}
      <div className={cn(includes ? 'mt-6' : 'mt-auto pt-6')}>
        {current
          ? <p className="rounded-xl bg-success-50 px-4 py-2.5 text-center text-sm font-medium text-success-600">Your current plan</p>
          : <Button to={cta?.to ?? PATHS.pricing} variant={highlight ? 'accent' : 'outline'} icon={ArrowRight} className="w-full flex-row-reverse">{cta?.label ?? 'Choose plan'}</Button>}
      </div>
    </div>
  );
}
