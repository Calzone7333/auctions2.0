/**
 * Admin pricing plan bodies (auctionhub_pricing_plans, migration 005). Strict: unknown fields are a 400, so id,
 * version bookkeeping, created_* and updated_* can never be sent. The slug is set once, on create, and never edited
 * (payment orders keep it as their plan id).
 */
import { z } from 'zod';

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;
const blankToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const line = (max, label) => z.string({ error: `${label} is required.` }).trim()
  .min(1, `${label} is required.`)
  .max(max, `Use at most ${max} characters.`)
  .refine((s) => !CONTROL.test(s), 'Contains characters that are not allowed.');

export const PRICING_LIMITS = Object.freeze({ maxPrice: 10_000_000, maxMonths: 60, maxFeatures: 12, featureLength: 120 });

/** The struck-through price must be higher than the current one; null = no discount. */
const ORIGINAL_TOO_LOW = 'The original price must be higher than the current price (or leave it empty).';
export const originalPriceOk = (price, original) => original == null || original > price;

const fields = {
  name: line(60, 'Plan name'),
  description: z.preprocess(blankToNull, line(300, 'Description').nullable()),
  priceInr: z.coerce.number({ error: 'Enter the amount in rupees.' })
    .int('Use whole rupees (no paise).')
    .min(1, 'The amount must be at least ₹1.')
    .max(PRICING_LIMITS.maxPrice, 'That is above ₹1 crore. Check the amount.'),
  originalPriceInr: z.preprocess(blankToNull, z.coerce.number({ error: 'Enter the original price in rupees.' })
    .int('Use whole rupees (no paise).')
    .min(1, 'The original price must be at least ₹1.')
    .max(PRICING_LIMITS.maxPrice, 'That is above ₹1 crore. Check the amount.')
    .nullable()),
  durationMonths: z.coerce.number({ error: 'Enter the duration in months.' })
    .int('Use whole months.')
    .min(1, 'The duration must be at least 1 month.')
    .max(PRICING_LIMITS.maxMonths, `The duration can be at most ${PRICING_LIMITS.maxMonths} months.`),
  features: z.array(line(PRICING_LIMITS.featureLength, 'A feature'), { error: 'Features must be a list.' })
    .max(PRICING_LIMITS.maxFeatures, `Use at most ${PRICING_LIMITS.maxFeatures} features.`)
    .refine((a) => new Set(a.map((s) => s.toLowerCase())).size === a.length, 'Each feature must be different.'),
  badge: z.preprocess(blankToNull, line(30, 'Badge').nullable()),
  sortOrder: z.coerce.number().int('Use a whole number.').min(0, 'Use 0 or more.').max(999, 'Use 999 or less.'),
  enabled: z.boolean({ error: 'Enabled must be true or false.' }),
  visible: z.boolean({ error: 'Visible must be true or false.' }),
};

export const planSlug = z.string({ error: 'Plan code is required.' }).trim().toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and single hyphens (e.g. "quarterly").')
  .min(2, 'Use at least 2 characters.').max(32, 'Use at most 32 characters.');

export const planCreate = z.strictObject({
  slug: planSlug,
  name: fields.name,
  description: fields.description.optional().default(null),
  priceInr: fields.priceInr,
  originalPriceInr: fields.originalPriceInr.optional().default(null),
  durationMonths: fields.durationMonths,
  features: fields.features.optional().default([]),
  badge: fields.badge.optional().default(null),
  sortOrder: fields.sortOrder.optional().default(0),
  // New plans start hidden and disabled unless the admin says otherwise.
  enabled: fields.enabled.optional().default(false),
  visible: fields.visible.optional().default(false),
}).refine((b) => originalPriceOk(b.priceInr, b.originalPriceInr), { path: ['originalPriceInr'], message: ORIGINAL_TOO_LOW });

/** Partial edit: every field optional, at least one, plus the version the edit was made from. */
export const planUpdate = z.strictObject({
  version: z.coerce.number({ error: 'Reload the plan before editing.' }).int().min(1),
  name: fields.name.optional(),
  description: fields.description.optional(),
  priceInr: fields.priceInr.optional(),
  originalPriceInr: fields.originalPriceInr.optional(),
  durationMonths: fields.durationMonths.optional(),
  features: fields.features.optional(),
  badge: fields.badge.optional(),
  sortOrder: fields.sortOrder.optional(),
  enabled: fields.enabled.optional(),
  visible: fields.visible.optional(),
}).refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'Nothing to change.' });

export const planIdParam = z.strictObject({ id: z.string().regex(/^\d{1,18}$/, 'Use a numeric id.') });
