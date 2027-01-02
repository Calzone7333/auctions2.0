import express, { Router } from 'express';
import cookieParser from 'cookie-parser';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { memoizeTtl } from '../utils/cache.js';
import { created, ok } from '../utils/response.js';
import { privateNoStore } from '../middleware/cacheControl.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { readAuthConfig } from '../auth/auth.config.js';
import { createDefaultSessionService } from '../auth/auth.routes.js';
import { requireCsrf } from '../auth/csrf.js';
import { loadPricing } from '../pricing/pricing.config.js';
import { readPaymentsConfig } from './payments.config.js';
import { createPaymentsRepository } from './payments.repository.js';
import { createPaymentsService } from './payments.service.js';
import { createOrderSchema, orderParamSchema, verifySchema } from './payments.schemas.js';
import { checkPaymentsDb, getPaymentsPool } from './paymentsDb.js';
import { createRazorpayGateway } from './razorpay.gateway.js';

const unavailable = () => ApiError.unavailable("Online payment isn't available yet.", 'PAYMENTS_UNAVAILABLE');

/**
 * Builds the payments module: { router, webhook, isAvailable }. While PAYMENTS_ENABLED is off (the default) or any
 * setting is missing or unsafe, every endpoint answers 503 PAYMENTS_UNAVAILABLE, no connection is opened and Razorpay
 * is never called. Tests inject { cfg, getPool, checkDb, gateway, loadPricing, sessionService, log }.
 */
export function createPayments(overrides = {}) {
  const cfg = overrides.cfg ?? readPaymentsConfig();
  const log = overrides.log ?? ((line) => console.warn(line));
  if (cfg.access?.premiumVerifiedIgnored) log('[payments] PREMIUM_VERIFIED_USER_IDS is set but ignored: AuctionBank Premium carry-over is disabled.');
  const getPool = overrides.getPool ?? (() => getPaymentsPool(cfg));
  if (cfg.enabled && cfg.problems.length) log(`[payments] switched on but unavailable: ${cfg.problems.join('; ')}`);

  const checkDb = memoizeTtl(async () => {
    const problems = await (overrides.checkDb ?? (() => checkPaymentsDb(getPool(), cfg.db.database)))();
    if (problems.length) log(`[payments] unavailable: ${problems.join('; ')}`);
    return problems;
  }, 30_000);
  const isAvailable = async () => cfg.problems.length === 0 && (await checkDb().catch(() => ['check failed'])).length === 0;
  /** 'open' to everyone, 'testers' only (test mode with a tester list), or 'off'. For the public Pricing page. */
  const checkoutState = async () => (!(await isAvailable()) ? 'off' : cfg.access.testersOnly ? 'testers' : 'open');
  const requireAvailable = asyncHandler(async (_req, _res, next) => next(await isAvailable() ? undefined : unavailable()));

  const service = cfg.problems.length ? null : createPaymentsService({
    cfg, log,
    repo: overrides.repo ?? createPaymentsRepository(getPool),
    gateway: overrides.gateway ?? createRazorpayGateway(cfg),
    loadPricing: overrides.loadPricing ?? loadPricing,
  });

  const authCfg = overrides.authCfg ?? readAuthConfig();
  const sessions = overrides.sessionService ?? createDefaultSessionService(authCfg);
  const csrf = requireCsrf(authCfg.corsOrigins);
  const perUser = (limit) => createRateLimiter({
    windowMs: 15 * 60_000, limit, message: 'Too many payment requests. Please wait a few minutes.', keyGenerator: (req) => `pay:${req.user.id}`,
  });

  const router = Router();
  router.use(privateNoStore, requireAvailable, cookieParser(), requireAuth(sessions));
  router.post('/orders', csrf, perUser(overrides.orderLimit ?? 10), validate(createOrderSchema, 'body'), asyncHandler(async (req, res) => {
    created(res, await service.createOrder(req.user, req.valid.body));
  }));
  router.post('/verify', csrf, perUser(30), validate(verifySchema, 'body'), asyncHandler(async (req, res) => {
    ok(res, await service.verify(req.user, req.valid.body));
  }));
  router.get('/access', perUser(300), (req, res) => ok(res, service.checkoutAccess(req.user)));
  router.get('/orders', perUser(300), asyncHandler(async (req, res) => {
    ok(res, await service.listOrders(req.user));
  }));
  router.get('/orders/:id', perUser(300), validate(orderParamSchema, 'params'), asyncHandler(async (req, res) => {
    ok(res, await service.getOrder(req.user, req.valid.params.id));
  }));

  /**
   * POST /api/payments/webhook. Mounted in app.js BEFORE express.json(): the signature covers the exact bytes.
   * 2xx = done (Razorpay stops); anything else = Razorpay retries for 24 hours.
   */
  const webhook = [
    requireAvailable,
    express.raw({ type: () => true, limit: '256kb' }),
    asyncHandler(async (req, res) => {
      ok(res, await service.webhook({ rawBody: req.body, signature: req.get('x-razorpay-signature'), eventId: req.get('x-razorpay-event-id') }));
    }),
  ];
  return { router, webhook, isAvailable, checkoutState };
}

/** The one instance the application uses (app.js webhook, routes/index.js router, catalog pricing flag). */
let shared;
export const payments = () => (shared ??= createPayments());
