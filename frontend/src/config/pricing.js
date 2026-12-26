/**
 * Subscription plans – the single source for the Pricing page, the homepage preview and the FAQ.
 * Change prices, names or features here only; components never contain plan data.
 * When the backend pricing endpoint is approved (GET /api/pricing), replace PRICING with its response in usePricing().
 *
 * STATUS (owner decision, 26 Dec 2026): official Madras Auction rates are NOT confirmed yet.
 *   – Every plan's price is null, so no amount is shown anywhere; cards say "Price on request".
 *     Do not fill in prices from other websites or from historical payment records.
 *   – `includesVerified: false` hides the paid-plan feature list until the owner confirms what a plan includes
 *     (today, signed-in users already see full details, so plan-only benefits are not yet defined).
 *   – Plan durations are kept as the page structure (1, 3, 6 and 12 months).
 *   – Online payment is not built: `checkout.enabled` is false, so plan buttons lead to the contact page.
 */

export const PRICING = {
  currency: 'INR',
  /** Shown under the prices. null = say nothing (GST treatment not confirmed). */
  taxNote: null,
  checkout: {
    enabled: false,
    /** Text and link used while online payment is unavailable. */
    unavailableLabel: 'Contact us for subscription details',
    unavailableNote: 'Subscription rates are being finalised. Contact us for subscription details.',
  },
  /** Paid-plan benefits are shown only once confirmed by the owner (see STATUS above). */
  includesVerified: false,
  /** What every paid plan includes. Each item must be something this site really offers. */
  includes: [
    'Full auction details: description, full address, area and bid increment',
    'Bank sale notice documents, where the bank has published them',
    'Bank and authorised officer contact details, where available',
    'Upcoming, live and past auctions across all categories',
    'Search and filter by city, bank, category, reserve price and date',
  ],
  /** Terms shown under the plans. Add billing terms (renewal, GST, refunds) only once the owner confirms them. */
  terms: [
    'Registration, EMD and bidding take place on the bank\'s e-auction portal named in its sale notice.',
  ],
  plans: [
    { id: '1m', name: 'Monthly', months: 1, price: null, description: 'Flexible access for a short property search.' },
    { id: '3m', name: 'Quarterly', months: 3, price: null, description: 'For buyers tracking auctions over a season.' },
    { id: '6m', name: 'Half-yearly', months: 6, price: null, description: 'For active buyers comparing many properties.' },
    { id: '12m', name: 'Annual', months: 12, price: null, description: 'For investors and professionals who follow auctions all year.' },
  ],
  /** The free account, shown first. */
  free: {
    name: 'Free',
    description: 'Browse and search every listing.',
    includes: [
      'Search and filter all listings',
      'Reserve price, EMD and auction dates',
      'Upcoming, live and past auctions',
    ],
  },
};

/** Derived values, computed rather than typed by hand so they can never disagree with the prices. */
export function planView(plan, plans = PRICING.plans) {
  const priced = plans.filter((p) => p.price != null);
  const perMonth = plan.price != null ? Math.round(plan.price / plan.months) : null;
  const lowest = priced.length ? Math.min(...priced.map((p) => p.price / p.months)) : null;
  return {
    ...plan,
    perMonth,
    durationLabel: plan.months === 12 ? '1 year' : `${plan.months} month${plan.months > 1 ? 's' : ''}`,
    bestValue: plan.price != null && priced.length > 1 && plan.price / plan.months === lowest,
  };
}

/** True once at least one plan has a confirmed price. */
export const hasPrices = (pricing = PRICING) => pricing.plans.some((p) => p.price != null);

/** Accessor used by components; swap for an API call later without touching them. */
export const usePricing = () => PRICING;
