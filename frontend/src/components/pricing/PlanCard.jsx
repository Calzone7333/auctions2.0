import { Check, ArrowRight, Sparkles } from 'lucide-react';
import { PATHS } from '@/config/site';
import { formatINR, cn } from '@/utils/format';
import Button from '@/components/ui/Button';
import Skeleton from '@/components/ui/Skeleton';

/**
 * Card colours, from the site palette. The bands keep these values in the dark theme too, so each uses fixed shades
 * with readable text (#15803d = the light theme's success-600). `highlight` is for the plan an admin gave a badge; the others take turns.
 */
const TONES = [
  { band: 'bg-brand-500 text-white', check: 'bg-brand-50 text-brand-600' },
  { band: 'bg-[#15803d] text-white', check: 'bg-success-50 text-success-600' },
  { band: 'bg-brand-900 text-white', check: 'bg-brand-50 text-brand-600' },
];
const HIGHLIGHT = { band: 'bg-accent-400 text-[#0a1a31]', check: 'bg-accent-50 text-accent-700' };

/**
 * One subscription plan (shape: planView() in config/pricing.js), published by an admin through GET /api/pricing.
 * Data-only: no prices or features in here.
 * `compact` = homepage preview (no description or feature list).
 * `cta` = { label, to } for a link, or { label, onClick, loading, disabled, note } for a payment button (note = small line under it).
 */
export default function PlanCard({ plan, cta, compact, current }) {
  const highlight = plan.tone === 'highlight';
  const tone = highlight ? HIGHLIGHT : TONES[Math.max(plan.tone ?? 0, 0) % TONES.length];
  const comingSoon = cta?.disabled && !cta.loading && !cta.onClick;
  const features = !compact && plan.features?.length ? plan.features : null;
  return (
    <div className={cn(
      'relative flex h-full flex-col rounded-card border bg-surface shadow-card lift',
      highlight ? 'border-accent-400 ring-2 ring-accent-400/70' : 'border-line',
    )}>
      {plan.badge && (
        <span className="absolute -top-3.5 left-1/2 inline-flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1 rounded-full bg-brand-900 px-3 py-1 text-xs font-semibold text-white shadow-sm">
          <Sparkles className="size-3.5 shrink-0 text-accent-300" /><span className="truncate">{plan.badge}</span>
        </span>
      )}
      <div className={cn('rounded-t-[calc(var(--radius-card)-1px)] px-5 pt-6 pb-5 text-center', tone.band)}>
        <h3 className="text-2xl break-words text-current">{plan.name}</h3>
        <p className="mt-0.5 text-xs font-semibold tracking-[0.16em] uppercase opacity-90">Membership</p>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="text-center">
          {plan.originalPrice && (
            <p className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
              <s className="text-base text-slate-500 tabular-nums"><span className="sr-only">Original price </span>{formatINR(plan.originalPrice)}</s>
              <span className="rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-semibold text-success-600">{plan.discount}% off</span>
            </p>
          )}
          <p className="mt-1.5 text-4xl font-bold tracking-tight text-brand-950 tabular-nums">{formatINR(plan.price)}</p>
          <p className="mt-1 text-sm text-slate-600">
            {plan.months > 1 ? <>for {plan.durationLabel} · <strong className="font-semibold text-brand-950">{formatINR(plan.perMonth)}/month</strong></> : <>for {plan.durationLabel}</>}
          </p>
          {!compact && plan.description && <p className="mt-3 text-sm text-slate-600">{plan.description}</p>}
        </div>
        {features && (
          <ul className="mt-5 flex-1 space-y-2.5 border-t border-line pt-5 text-sm text-slate-700">
            {features.map((f) => (
              <li key={f} className="flex gap-2.5">
                <span className={cn('mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-full', tone.check)}><Check className="size-3" strokeWidth={3} /></span>
                <span className="min-w-0 break-words">{f}</span>
              </li>
            ))}
          </ul>
        )}
        <div className={cn(features ? 'mt-6' : 'mt-auto pt-5')}>
          {current
            ? <p className="rounded-xl bg-success-50 px-4 py-2.5 text-center text-sm font-medium text-success-600">Your current plan</p>
            : (
              <Button {...(cta?.onClick || cta?.disabled
                ? { type: 'button', onClick: cta.onClick, loading: cta.loading, disabled: cta.disabled, 'aria-label': `${cta.label}: ${plan.name}` }
                : { to: cta?.to ?? PATHS.pricing })}
                variant={comingSoon ? 'outline' : highlight ? 'accent' : 'primary'} icon={cta?.disabled && !cta?.loading ? undefined : ArrowRight}
                className={cn('w-full flex-row-reverse px-3', comingSoon && 'bg-surface-2! text-slate-600! disabled:opacity-100!')}>{cta?.label ?? 'View plan'}</Button>
            )}
          {!current && cta?.note && <p className="mt-2 text-center text-xs text-slate-600">{cta.note}</p>}
        </div>
      </div>
    </div>
  );
}

/** Placeholder card while plans load: same shape, no amounts. */
export function PlanCardSkeleton() {
  return (
    <div aria-hidden className="flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <Skeleton className="h-24 w-full rounded-none" />
      <div className="flex flex-1 flex-col items-center p-5">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="mt-3 h-9 w-32" />
        <div className="mt-6 w-full space-y-3">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-4 w-full" />)}</div>
        <Skeleton className="mt-6 h-11 w-full rounded-xl" />
      </div>
    </div>
  );
}
