import { Router } from 'express';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { privateNoStore } from '../middleware/cacheControl.js';
import { requirePremium } from '../middleware/requirePremium.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { listQuerySchema, featuredQuerySchema, idParamSchema } from '../validation/auction.schemas.js';
import { createDetailsController } from '../controllers/auction.controller.js';
import * as c from '../controllers/auction.controller.js';
import { createDefaultSessionService } from '../auth/auth.routes.js';
import { readAuthConfig } from '../auth/auth.config.js';
import { createDetailsGate } from '../services/detailsGate.js';
import * as auctions from '../services/auction.service.js';

/**
 * /api/auctions: public, read-only. Signed-in routes: GET /:id/full (full details) and GET /members (the list with past
 * auctions' prices and dates). Both need Premium while PREMIUM_ACCESS_REQUIRED is on.
 * Dependencies are injectable for tests: { getAuction, isGateActive, premiumRequired, sessionService, fullLimit }.
 */
export function createAuctionRouter(overrides = {}) {
  const router = Router();

  // Public read-only endpoints: generous per-IP limit to stop scraping/abuse (429 now carries code RATE_LIMITED too).
  router.use(createRateLimiter({ windowMs: 15 * 60_000, limit: 600, message: 'Too many requests, please slow down.' }));

  const noQuery = validate(z.strictObject({}));
  const premiumRequired = overrides.premiumRequired ?? env.premiumAccessRequired;
  const premium = requirePremium(premiumRequired);
  const details = createDetailsController({
    premiumRequired,
    getAuction: overrides.getAuction ?? auctions.getAuction,
    isGateActive: overrides.isGateActive ?? createDetailsGate(),
  });
  const sessions = overrides.sessionService ?? createDefaultSessionService(readAuthConfig());

  // Full records per signed-in account, so an account can't bulk-copy the catalogue.
  const perUser = createRateLimiter({
    windowMs: 15 * 60_000,
    limit: overrides.fullLimit ?? 300,
    keyGenerator: (req) => `user:${req.user.id}`,
    message: 'Too many detail requests. Please wait a few minutes.',
  });

  router.get('/', validate(listQuerySchema), asyncHandler(c.list));
  router.get('/members', privateNoStore, validate(listQuerySchema), requireAuth(sessions), premium, perUser, asyncHandler(c.memberList));
  router.get('/featured', validate(featuredQuerySchema), asyncHandler(c.featured));
  router.get('/stats', noQuery, asyncHandler(c.stats));
  router.get('/filters', noQuery, asyncHandler(c.filters));
  // The token is checked before any database lookup, so signed-out callers can't probe which ids exist.
  router.get('/:id/full', privateNoStore, noQuery, validate(idParamSchema, 'params'), requireAuth(sessions), premium, perUser, asyncHandler(details.full));
  router.get('/:id', noQuery, validate(idParamSchema, 'params'), asyncHandler(details.detail));

  return router;
}

export default createAuctionRouter;
