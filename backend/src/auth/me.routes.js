import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { validate } from '../middleware/validate.js';
import { readAuthConfig } from './auth.config.js';
import { requireCsrf } from './csrf.js';
import { ACCOUNT_CHANGES_ENABLED, requireAccountChanges } from './features.js';
import cookieParser from 'cookie-parser';
import { requireAuth } from '../middleware/requireAuth.js';
import { noStore } from '../middleware/cacheControl.js';
import { createDefaultSessionService } from './auth.routes.js';
import { createSessionRepository } from './session.repository.js';
import { getAuthPool } from './authDb.js';
import { publicUser } from './session.service.js';
import { auctionIdParamSchema, changePasswordSchema, pageQuerySchema, profileSchema, sessionIdParamSchema } from './auth.schemas.js';
import { env } from '../config/env.js';
import { noticeIndex } from '../media/noticeIndex.js';
import { CARD_COLUMNS, hidePastInfo, nowIST, toCard } from '../utils/auctionMapper.js';
import { getPlaceholderImages } from '../services/auction.service.js';
import { ok, noContent } from '../utils/response.js';

// requireAuth now lives in middleware/; re-exported here so existing imports keep working.
export { requireAuth };

/**
 * /api/me/*: the signed-in user's own data. The user id always comes from the verified token,
 * never from the URL or body, so one user can't read or change another user's data.
 */
export function createMeRouter(overrides = {}) {
  const cfg = overrides.cfg ?? readAuthConfig();
  const sessions = overrides.sessionService ?? createDefaultSessionService(cfg, overrides);
  const repo = overrides.sessionRepo ?? createSessionRepository(() => getAuthPool(cfg), { legacyTimeZone: cfg.legacyTimeZone, paidModesFor: cfg.paidModesFor, otherPremiumVerified: cfg.otherPremiumVerified });
  const premiumRequired = overrides.premiumRequired ?? env.premiumAccessRequired;
  const placeholders = overrides.getPlaceholders ?? getPlaceholderImages;
  const noticeTest = overrides.noticeTest ?? noticeIndex.noticeTest;
  const csrf = requireCsrf(cfg.corsOrigins);
  // Writes to existing rows (profile, password, saved auctions) stay off: see features.js.
  const changes = requireAccountChanges(overrides.accountChangesEnabled ?? ACCOUNT_CHANGES_ENABLED);

  const router = Router();
  router.use(cookieParser());
  router.use(noStore);
  router.use(requireAuth(sessions));

  router.get('/profile', (req, res) => ok(res, publicUser(req.user)));

  router.patch('/profile', changes, validate(profileSchema, 'body'), asyncHandler(async (req, res) => {
    ok(res, await sessions.updateProfile(req.user, req.valid.body));
  }));

  router.post('/password', changes, csrf, validate(changePasswordSchema, 'body'), asyncHandler(async (req, res) => {
    const { currentPassword, password } = req.valid.body;
    ok(res, await sessions.changePassword(req.user, currentPassword, password));
  }));

  router.get('/sessions', asyncHandler(async (req, res) => {
    ok(res, await repo.listSessions(req.user.id));
  }));
  router.delete('/sessions/:id', csrf, validate(sessionIdParamSchema, 'params'), asyncHandler(async (req, res) => {
    if (!(await repo.revokeSession(req.user.id, req.valid.params.id))) throw ApiError.notFound('Session not found');
    noContent(res);
  }));
  router.post('/sessions/revoke-all', csrf, asyncHandler(async (req, res) => {
    await sessions.logoutAll(req.user);
    noContent(res);
  }));

  router.get('/saved-auctions/ids', asyncHandler(async (req, res) => {
    ok(res, await repo.savedAuctionIds(req.user.id));
  }));
  router.get('/saved-auctions', validate(pageQuerySchema), asyncHandler(async (req, res) => {
    const { page, limit } = req.valid.query;
    const [{ rows, total }, ph, isNotice] = await Promise.all([repo.listSavedAuctions(req.user.id, CARD_COLUMNS, limit, (page - 1) * limit), placeholders(), noticeTest()]);
    const now = nowIST();
    const show = premiumRequired && req.user.accountType !== 'PREMIUM' ? hidePastInfo : (c) => c;
    ok(res, rows.map((r) => show(toCard(r, { now, placeholders: ph, isNotice }))),
      { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
  }));
  router.put('/saved-auctions/:auctionId', changes, validate(auctionIdParamSchema, 'params'), asyncHandler(async (req, res) => {
    const { auctionId } = req.valid.params;
    if (!(await repo.auctionIsActive(auctionId))) throw ApiError.notFound('Auction not found');
    await repo.saveAuction(req.user.id, auctionId);
    noContent(res);
  }));
  router.delete('/saved-auctions/:auctionId', changes, validate(auctionIdParamSchema, 'params'), asyncHandler(async (req, res) => {
    await repo.unsaveAuction(req.user.id, req.valid.params.auctionId);
    noContent(res);
  }));

  /**
   * Identity verification (KYC). Not available: no storage, schema or access-control design has been approved
   * for identity documents, so nothing is accepted or stored.
   */
  router.all('/kyc', (_req, _res, next) => next(ApiError.unavailable(
    "Identity verification isn't available yet. Secure private storage for identity documents has not been approved, so no documents are accepted.",
    'KYC_UNAVAILABLE',
  )));

  return router;
}
