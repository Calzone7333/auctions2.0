/**
 * Subscription pricing, served by GET /api/pricing from ONE owner-approved backend file.
 *
 * Why a file and not the database: aquection_db has no plans/prices table. Plan status lives only in
 * users.account_type (FREE | PREMIUM) and users.plan_expiry_date, and `payments` records orders, not offers.
 * Prices are therefore configuration that the owner approves, never values invented by the application.
 *
 * Switch: PRICING_APPROVED must be exactly "true" (owner decision, 26 Dec 2026: no prices are shown until the
 * official Madras Auction rates are confirmed). Off → { available: false, reason: 'not_approved' }; the file isn't read.
 * Source: PRICING_CONFIG_FILE (absolute path), else backend/config/pricing.json. No file → { available: false }
 * and the website says pricing isn't published. Nothing is ever defaulted: a file that fails validation is
 * refused as a whole, and the `approval` block (who approved the prices, and when) is mandatory.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { memoizeTtl } from '../utils/cache.js';

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_PRICING_FILE = path.join(BACKEND, 'config', 'pricing.json');

const text = (max) => z.string().trim().min(1).max(max);
const planSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/, 'lower-case letters, digits and hyphens'),
  name: text(60),
  durationMonths: z.number().int().min(1).max(60),
  /** Whole rupees, as charged (GST treatment stated in taxNote). */
  priceInr: z.number().int().positive().max(10_000_000),
  description: text(200).optional(),
  /** The users.account_type a purchase grants. Only PREMIUM exists in the shared database. */
  accountType: z.literal('PREMIUM').default('PREMIUM'),
});

export const pricingSchema = z.strictObject({
  currency: z.literal('INR'),
  approval: z.strictObject({
    approvedBy: text(120),
    approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
    /** Optional note on where the figures come from, e.g. "matches the other application's checkout". */
    source: text(300).optional(),
  }),
  /** Shown under the prices; null = say nothing about tax. */
  taxNote: text(200).nullable().default(null),
  plans: z.array(planSchema).min(1).max(12)
    .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, 'plan ids must be unique'),
  includes: z.array(text(160)).max(20).default([]),
  terms: z.array(text(300)).max(20).default([]),
  free: z.strictObject({ name: text(60), description: text(200).optional(), includes: z.array(text(160)).max(20).default([]) }).optional(),
});

/** → { available: true, pricing } or { available: false, reason, problems? }. Never throws. */
export async function loadPricing(e = process.env) {
  if (String(e.PRICING_APPROVED ?? '').trim() !== 'true') return { available: false, reason: 'not_approved' };
  const file = (e.PRICING_CONFIG_FILE ?? '').trim() || DEFAULT_PRICING_FILE;
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { available: false, reason: 'not_configured' };
    return { available: false, reason: 'unreadable', problems: [err.code ?? 'read error'] };
  }
  let json;
  try { json = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { return { available: false, reason: 'invalid', problems: ['not valid JSON'] }; }
  const parsed = pricingSchema.safeParse(json);
  if (!parsed.success) {
    return { available: false, reason: 'invalid', problems: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  return { available: true, pricing: parsed.data };
}

/** What the public API returns: plans plus derived per-month prices; approval details stay on the server. */
export function toPublicPricing(result) {
  if (!result.available) return { available: false, reason: result.reason, checkoutAvailable: false };
  const { approval, plans, ...rest } = result.pricing;
  const perMonth = (p) => Math.round(p.priceInr / p.durationMonths);
  const lowest = Math.min(...plans.map(perMonth));
  return {
    available: true,
    ...rest,
    plans: plans.map((p) => ({ ...p, perMonthInr: perMonth(p), bestValue: plans.length > 1 && perMonth(p) === lowest })),
    approvedOn: approval.approvedOn,
    // AuctionHub has no payment flow: purchases happen in the other application or by enquiry.
    checkoutAvailable: false,
  };
}

/** Re-read at most once a minute, so an approved change applies without a restart. */
export const createPricingSource = ({ env = process.env, log = () => {} } = {}) => memoizeTtl(async () => {
  const r = await loadPricing(env);
  if (!r.available && !['not_configured', 'not_approved'].includes(r.reason)) log(`[pricing] refused: ${r.reason}${r.problems ? ` (${r.problems.join('; ')})` : ''}`);
  return toPublicPricing(r);
}, 60_000);
