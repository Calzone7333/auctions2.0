import { useCallback, useEffect, useState } from 'react';
import { api } from '@/services/api';

/**
 * Subscription plans for the Pricing page and the homepage preview.
 *
 * Plans, amounts, durations, features and badges come ONLY from the backend (GET /api/pricing), where a SUPER_ADMIN
 * manages them in the admin panel (Admin → Pricing). Nothing here contains a plan or an amount: until the backend
 * publishes at least one plan, the page says so and shows the free account.
 *
 * Showing and selling are separate: plans are listed as soon as they are published, while `checkout.enabled` is true
 * only when the backend reports checkoutAvailable (prices approved, payments switched on and ready, src/payments).
 * It is never turned on from here.
 */
export const PRICING = Object.freeze({
  currency: 'INR',
  /** Shown under the prices. null = say nothing (GST treatment not confirmed). */
  taxNote: null,
  checkout: Object.freeze({ enabled: false, restricted: false }),
  /** Shown under the plans. Add billing terms (renewal, GST, refunds) only once the owner confirms them. */
  terms: Object.freeze([
    'Registration, EMD and bidding take place on the bank\'s e-auction portal named in its sale notice.',
  ]),
  plans: Object.freeze([]),
  /** The free account, shown beside the plans. */
  free: Object.freeze({
    name: 'Free',
    description: 'Browse and search every listing.',
    includes: Object.freeze([
      'Search and filter all listings',
      'Reserve price, EMD and auction dates',
      'Upcoming and live auctions',
    ]),
  }),
});

const durationLabel = (months) => {
  if (months % 12 === 0) return months === 12 ? '1 year' : `${months / 12} years`;
  return `${months} month${months > 1 ? 's' : ''}`;
};

/** Derived values, computed rather than typed by hand so they can never disagree with the prices. */
export function planView(plan, plans = [plan]) {
  const perMonth = Math.round(plan.price / plan.months);
  const lowest = Math.min(...plans.map((p) => p.price / p.months));
  return {
    ...plan,
    perMonth,
    durationLabel: durationLabel(plan.months),
    bestValue: plans.length > 1 && plan.price / plan.months === lowest,
    /** Card colour: a plan with a badge gets the highlight, the others take turns (PlanCard.jsx TONES). */
    tone: plan.badge ? 'highlight' : plans.filter((p) => !p.badge).findIndex((p) => p.id === plan.id),
  };
}

/** True once at least one plan is published. */
export const hasPrices = (pricing = PRICING) => pricing.plans.length > 0;

const validPlan = (p) => p && typeof p.id === 'string' && typeof p.name === 'string'
  && Number.isInteger(p.priceInr) && p.priceInr > 0 && Number.isInteger(p.durationMonths) && p.durationMonths > 0;

/** GET /api/pricing → the shape above. Nothing published (or nothing usable) → PRICING, which has no plans. */
export function fromApi(d) {
  const plans = Array.isArray(d?.plans) ? d.plans.filter(validPlan) : [];
  if (!d?.available || !plans.length) return PRICING;
  return {
    ...PRICING,
    taxNote: d.taxNote ?? null,
    // restricted: open only to named testers (hooks/useCheckoutAccess.js asks the backend about the signed-in account).
    checkout: { enabled: d.checkoutAvailable === true, restricted: d.checkoutRestricted === true },
    updatedAt: d.updatedAt ?? null,
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      months: p.durationMonths,
      price: p.priceInr,
      // Both or neither: a struck-through price only makes sense with its discount.
      ...(Number.isInteger(p.originalPriceInr) && p.originalPriceInr > p.priceInr && p.discountPercent > 0
        ? { originalPrice: p.originalPriceInr, discount: p.discountPercent } : { originalPrice: null, discount: null }),
      description: p.description ?? null,
      features: Array.isArray(p.features) ? p.features.filter((f) => typeof f === 'string' && f.trim()) : [],
      badge: p.badge ?? null,
    })),
  };
}

let request = null;
let requestedAt = 0;
/** Re-read after a minute, so a tab left open picks up an admin's change without a full reload. */
const MAX_AGE_MS = 60_000;
const load = () => {
  if (request && Date.now() - requestedAt > MAX_AGE_MS) request = null;
  if (!request) requestedAt = Date.now();
  request ??= api.get('/pricing').then((r) => ({ status: 'ready', pricing: fromApi(r?.data) }))
    .catch(() => { request = null; return { status: 'error', pricing: PRICING }; });
  return request;
};
/** Forget the last answer (the admin panel calls this after saving, so the public page re-reads). */
export const refreshPricing = () => { request = null; };

/**
 * Accessor used by components → { ...pricing, status: 'loading' | 'ready' | 'error', reload }.
 * While loading and after an error `plans` is empty: no amount is ever invented.
 */
export function usePricing() {
  const [state, setState] = useState({ status: 'loading', pricing: PRICING });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let on = true;
    load().then((s) => { if (on) setState(s); });
    return () => { on = false; };
  }, [attempt]);
  const reload = useCallback(() => { refreshPricing(); setState({ status: 'loading', pricing: PRICING }); setAttempt((n) => n + 1); }, []);
  return { ...state.pricing, status: state.status, reload };
}
