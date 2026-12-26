import { z } from 'zod';
import { CATEGORY_GROUPS, CATEGORY_SLUGS, RESIDENTIAL_SUBTYPE_SLUGS } from '../utils/auctionMapper.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)), 'is not a valid date');
const money = z.coerce.number({ error: 'must be a number' }).min(0, 'must be 0 or more').max(1e13, 'is too large');
const shortText = z.string().trim().min(1).max(100, 'must be at most 100 characters');

export const STATUS_FILTERS = ['upcoming', 'live', 'past', 'tbc', 'all'];
export const SORTS = ['relevance', 'date_asc', 'date_desc', 'price_asc', 'price_desc', 'newest'];

export const listQuerySchema = z
  .strictObject({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
    q: z.string().trim().min(2, 'must be at least 2 characters').max(100).optional(),
    status: z.enum(STATUS_FILTERS).default('upcoming'),
    // A category slug, or a group of slugs such as 'residential' (CATEGORY_GROUPS).
    category: z.enum([...CATEGORY_SLUGS, ...Object.keys(CATEGORY_GROUPS)]).optional(),
    city: shortText.optional(),
    bank: shortText.optional(),
    minPrice: money.optional(),
    maxPrice: money.optional(),
    from: date.optional(),
    to: date.optional(),
    possession: z.enum(['physical', 'symbolic']).optional(),
    // Residential subtypes, comma-separated (e.g. "apartment,duplex"); matches any of them.
    subtype: z.string().trim().max(100)
      .transform((s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))])
      .pipe(z.array(z.enum(RESIDENTIAL_SUBTYPE_SLUGS, { error: `must be one or more of: ${RESIDENTIAL_SUBTYPE_SLUGS.join(', ')}` })).min(1, 'must name at least one subtype'))
      .optional(),
    sort: z.enum(SORTS).optional(),
    hasImage: z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1').optional(),
  }, { error: (iss) => (iss.code === 'unrecognized_keys' ? `unknown parameter(s): ${iss.keys.join(', ')}` : undefined) })
  .superRefine((v, ctx) => {
    if (v.minPrice != null && v.maxPrice != null && v.minPrice > v.maxPrice) ctx.addIssue({ code: 'custom', path: ['minPrice'], message: 'must not be greater than maxPrice' });
    if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', path: ['from'], message: 'must not be after "to"' });
  });

export const featuredQuerySchema = z.strictObject({ limit: z.coerce.number().int().min(1).max(12).default(6) });

export const idParamSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be an auction id or property id'),
});
