import { Router } from 'express';
import { z } from 'zod';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { listQuerySchema } from '../validation/auction.schemas.js';
import { createCatalogService } from './catalog.service.js';
import { createPricingSource } from '../pricing/pricing.config.js';

const publicCache = (res, seconds) => res.set('Cache-Control', `public, max-age=${seconds}`);
const limiter = () => createRateLimiter({ windowMs: 15 * 60_000, limit: 600, message: 'Too many requests, please slow down.' });

/**
 * /api/catalog: public, read-only.
 *   GET /         hubs (Property, Machinery & Vehicles, Gold) → categories with live counts, sub-groups, top property types
 *   GET /facets   filter options with counts for a listing query; accepts exactly the parameters of GET /api/auctions
 */
export function createCatalogRouter({ service = createCatalogService() } = {}) {
  const router = Router();
  router.use(limiter());
  router.get('/', validate(z.strictObject({})), asyncHandler(async (_req, res) => {
    publicCache(res, 120);
    ok(res, await service.catalog());
  }));
  router.get('/facets', validate(listQuerySchema), asyncHandler(async (req, res) => {
    const { page, limit, sort, ...filters } = req.valid.query; // paging and order don't change the facets
    publicCache(res, 60);
    ok(res, await service.facets(filters));
  }));
  return router;
}

/** /api/pricing: public, read-only. Plans from the owner-approved backend config, or { available: false }. */
export function createPricingRouter({ source = createPricingSource({ log: (l) => console.warn(l) }) } = {}) {
  const router = Router();
  router.use(limiter());
  router.get('/', validate(z.strictObject({})), asyncHandler(async (_req, res) => {
    publicCache(res, 300);
    ok(res, await source());
  }));
  return router;
}
