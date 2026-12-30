import { z } from 'zod';
import { CATEGORY_SLUGS } from '../utils/auctionMapper.js';

const unknownKeys = { error: (iss) => (iss.code === 'unrecognized_keys' ? `unknown parameter(s): ${iss.keys.join(', ')}` : undefined) };
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)), 'is not a valid date');
const shortText = z.string().trim().min(1).max(100, 'must be at most 100 characters');
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const limit = (max, dflt) => z.coerce.number().int().min(1).max(max).default(dflt);
const order = z.enum(['asc', 'desc']).optional();

const rangeRefine = (v, ctx) => {
  if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', path: ['from'], message: 'must not be after "to"' });
};

/** from / to filter auction_date (Indian local dates), inclusive. */
export const rangeQuerySchema = z.strictObject({ from: date.optional(), to: date.optional() }, unknownKeys).superRefine(rangeRefine);

export const ADMIN_STATUSES = ['all', 'upcoming', 'live', 'past', 'tbc'];
export const AUCTION_SORTS = ['id', 'title', 'bank', 'city', 'reservePrice', 'auctionDate', 'updatedAt'];

export const auctionListSchema = z.strictObject({
  page,
  limit: limit(100, 25),
  q: z.string().trim().min(2, 'must be at least 2 characters').max(100).optional(),
  status: z.enum(ADMIN_STATUSES).default('all'),
  listed: z.enum(['all', 'active', 'inactive']).default('all'),
  bank: shortText.optional(),
  city: shortText.optional(),
  category: z.enum(CATEGORY_SLUGS).optional(),
  from: date.optional(),
  to: date.optional(),
  sort: z.enum(AUCTION_SORTS).default('updatedAt'),
  order,
}, unknownKeys).superRefine(rangeRefine);

/** Numeric auction id or property id (same rule as the public API). */
export const auctionIdSchema = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be an auction id or property id') });

export const REPORT_GROUPS = ['status', 'bank', 'city', 'category', 'month'];
export const reportQuerySchema = z.strictObject({
  groupBy: z.enum(REPORT_GROUPS).default('status'),
  from: date.optional(),
  to: date.optional(),
}, unknownKeys).superRefine(rangeRefine);

export const bankListSchema = z.strictObject({
  page,
  limit: limit(100, 25),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['name', 'total', 'upcoming', 'reserve']).default('total'),
  order,
}, unknownKeys);

export const USER_SORTS = ['createdAt', 'name', 'email'];
export const userListSchema = z.strictObject({
  page,
  limit: limit(100, 25),
  q: z.string().trim().min(2, 'must be at least 2 characters').max(100).optional(),
  role: z.enum(['USER', 'ADMIN']).optional(),
  accountType: z.enum(['FREE', 'PREMIUM']).optional(),
  status: z.enum(['active', 'blocked', 'locked']).optional(),
  sort: z.enum(USER_SORTS).default('createdAt'),
  order,
}, unknownKeys);

export const userIdSchema = z.strictObject({ id: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER) });

export const noQuerySchema = z.strictObject({}, unknownKeys);

// ---- read-only insights (admin.insights.js) ----

export const PAYMENT_SORTS = ['createdAt', 'amount'];
export const paymentListSchema = z.strictObject({
  page,
  limit: limit(100, 25),
  /** Status text as stored (e.g. "created"); compared lower-cased. */
  status: z.string().trim().regex(/^[A-Za-z_]{1,32}$/, 'must be a payment status').optional(),
  from: date.optional(),
  to: date.optional(),
  sort: z.enum(PAYMENT_SORTS).default('createdAt'),
  order,
}, unknownKeys).superRefine(rangeRefine);

// ---- purchases on this site (admin.purchases.js) ----
const mode = z.enum(['live', 'test']).optional();
export const purchaseListSchema = z.strictObject({
  page, limit: limit(100, 25), mode,
  status: z.enum(['paid', 'refunded', 'attempt_failed', 'created', 'creating', 'create_failed']).optional(),
}, unknownKeys);
/** review=true → only events a person has to look at. */
export const purchaseEventsSchema = z.strictObject({
  page, limit: limit(100, 25), mode, review: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
}, unknownKeys);

export const MEDIA_FILTERS = ['all', 'gallery', 'notices', 'noPhoto', 'noNotice', 'none'];
export const mediaListSchema = z.strictObject({
  page,
  limit: limit(100, 25),
  q: z.string().trim().min(2, 'must be at least 2 characters').max(100).optional(),
  has: z.enum(MEDIA_FILTERS).default('all'),
  listed: z.enum(['all', 'active', 'inactive']).default('all'),
}, unknownKeys);

export const blogListSchema = z.strictObject({ page, limit: limit(100, 25) }, unknownKeys);
