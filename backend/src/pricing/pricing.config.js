/**
 * Subscription pricing, served by GET /api/pricing and used by checkout (src/payments) as the ONLY source of amounts.
 *
 * Source (28 Dec 2026): the auctionhub_pricing_plans table (migration 005), managed by a SUPER_ADMIN in the admin
 * panel; migration 006 adds the four default plans as ordinary rows. No plan or amount is hard-coded here.
 *
 * SHOWING plans and SELLING them are separate:
 *   - shown (loadPublicPlans, GET /api/pricing): every plan that is enabled AND visible, whether or not payments are on.
 *     A SUPER_ADMIN publishes a plan by switching both on.
 *   - sold  (loadPricing, src/payments): additionally needs PRICING_APPROVED=true, the owner's approval of the prices.
 *     Without it loadPricing refuses before any database read, so no order can be created, and checkoutAvailable is false.
 *
 * When there is nothing to return:
 *   - PRICING_APPROVED is not exactly "true"      → { available: false, reason: 'not_approved' } (loadPricing only)
 *   - table missing or not granted (migration 005) → { available: false, reason: 'pricing_not_setup' } (a setup step, not a fault)
 *   - no plan both enabled and visible          → { available: false, reason: 'no_plans' }
 *   - database error                            → { available: false, reason: 'unavailable' }
 * Reads use the application's READ ONLY pool: the same aquection_db connection as the rest of the site. There is no
 * other pricing database, in development or production (docs/pricing-activation.md).
 */
import { query as readQuery } from '../config/db.js';
import { pricingRepository } from './pricing.repository.js';

const readOnly = { query: async (sql, params) => [await readQuery(sql, params)] };
/** An account with table-level grants gets "access denied" for a table that doesn't exist, so that means not set up too. */
export const NOT_SET_UP = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_TABLEACCESS_DENIED_ERROR']);

/** The owner's approval to SELL at the published prices. Only the exact word "true" counts. */
export const pricingApproved = (e = process.env) => e.PRICING_APPROVED === 'true';

/** Whole-number discount, or null when there is no higher original price. */
export const discountPercent = (price, original) => (original > price ? Math.round((1 - price / original) * 100) : null);

/** For checkout: the published plans, only once PRICING_APPROVED is on. */
export async function loadPricing({ q = readOnly, approved = pricingApproved() } = {}) {
  return approved ? loadPublicPlans({ q }) : { available: false, reason: 'not_approved' };
}

/**
 * For display: → { available: true, pricing: { currency, plans, updatedAt } } or { available: false, reason }. Never throws.
 * Plan shape kept for src/payments: { id (the permanent slug), name, durationMonths, priceInr, description, accountType }.
 */
export async function loadPublicPlans({ q = readOnly } = {}) {
  let plans;
  try {
    plans = await pricingRepository.publicPlans(q);
  } catch (e) {
    const code = e?.code ?? e?.cause?.code;
    return { available: false, reason: NOT_SET_UP.has(code) ? 'pricing_not_setup' : 'unavailable' };
  }
  if (!plans.length) return { available: false, reason: 'no_plans' };
  return {
    available: true,
    pricing: {
      currency: 'INR',
      updatedAt: plans.map((p) => p.updatedAt).filter(Boolean).sort().at(-1) ?? null,
      plans: plans.map((p) => ({
        id: p.slug,
        name: p.name,
        durationMonths: p.durationMonths,
        priceInr: p.priceInr,
        originalPriceInr: p.originalPriceInr,
        discountPercent: discountPercent(p.priceInr, p.originalPriceInr),
        description: p.description,
        features: p.features,
        badge: p.badge,
        /** The users.account_type a purchase grants. Only PREMIUM exists in the shared database. */
        accountType: 'PREMIUM',
      })),
    },
  };
}

/** What the public API returns: plans plus derived per-month prices. Admin ids, versions and flags stay on the server. */
export function toPublicPricing(result, checkout = false) {
  if (!result.available) return { available: false, reason: result.reason, checkoutAvailable: false, checkoutRestricted: false };
  const { plans, currency, updatedAt } = result.pricing;
  const perMonth = (p) => Math.round(p.priceInr / p.durationMonths);
  const lowest = Math.min(...plans.map(perMonth));
  return {
    available: true,
    currency,
    updatedAt,
    plans: plans.map((p) => ({ ...p, perMonthInr: perMonth(p), bestValue: plans.length > 1 && perMonth(p) === lowest })),
    /** True only while the prices are approved for sale AND online payment is switched on and ready (src/payments). */
    checkoutAvailable: checkout === true || checkout === 'open',
    /** Test mode: open to named testers only. Signed-in pages ask GET /api/payments/access; everyone else sees "coming soon". */
    checkoutRestricted: checkout === 'testers',
  };
}

const sources = new Set();
/** Called after every admin pricing change, so the Pricing page shows it on the next request. */
export function invalidatePricing() {
  for (const s of sources) s.clear();
}

/** Cached for `ttlMs` (30 s), and cleared at once by invalidatePricing(). */
export function createPricingSource({ load = loadPublicPlans, approved = pricingApproved, checkoutReady = async () => false, log = () => {}, ttlMs = 30_000 } = {}) {
  let entry = null;
  const source = async () => {
    if (entry && entry.expires > Date.now()) return entry.value;
    const value = (async () => {
      const r = await load();
      if (!r.available && r.reason === 'unavailable') log('[pricing] plans could not be read from the database');
      return toPublicPricing(r, r.available && approved() ? await checkoutReady() : false);
    })();
    entry = { value, expires: Date.now() + ttlMs };
    value.catch(() => { entry = null; });
    return value;
  };
  const handle = { clear: () => { entry = null; } };
  sources.add(handle);
  source.clear = handle.clear;
  return source;
}
