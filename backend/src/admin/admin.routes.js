import { Router } from 'express';
import cookieParser from 'cookie-parser';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { created, ok } from '../utils/response.js';
import { clearCache, memoizeTtl } from '../utils/cache.js';
import { noticeIndex } from '../media/noticeIndex.js';
import { requireCsrf } from '../auth/csrf.js';
import { validate } from '../middleware/validate.js';
import { privateNoStore } from '../middleware/cacheControl.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireAdminSession } from '../middleware/requireAdminSession.js';
import { createDefaultAdminAuthService } from '../adminAuth/adminAuth.routes.js';
import { readAdminAuthConfig } from '../adminAuth/adminAuth.config.js';
import { publicAdmin } from '../adminAuth/adminAuth.service.js';
import { createAdminRepository } from '../adminAuth/adminAuth.repository.js';
import { getAdminPool } from '../adminAuth/adminDb.js';
import { createAdminManagementService } from '../adminAuth/adminManagement.service.js';
import { adminCreateSchema, adminIdParam, adminRoleSchema, adminStatusSchema } from '../adminAuth/adminAuth.schemas.js';
import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { readAuthConfig } from '../auth/auth.config.js';
import { getAuthPool } from '../auth/authDb.js';
import { checkPasswordResetPrerequisites, checkRegistrationPrerequisites } from '../auth/prerequisites.js';
import { getFilterOptions, getPlaceholderImages } from '../services/auction.service.js';
import { canonicalCity } from '../utils/auctionMapper.js';
import { readAdminConfig } from './admin.config.js';
import { createAdminAuctionRepository, createAdminUserRepository } from './admin.repository.js';
import { createAdminService } from './admin.service.js';
import { createPurchasesService } from './admin.purchases.js';
import { createInsightsRepository, createInsightsService } from './admin.insights.js';
import { createAccountQuery } from './adminReadDb.js';
import { DEV_PREVIEW_SESSION, devPreviewGuard, readDevPreviewConfig } from './devPreview.js';
import { createWriteService } from './admin.write.service.js';
import { createWriteSchemas, idParam, mediaKindParam, uploadKindParam } from './admin.write.schemas.js';
import { createWriterCheck, getWriterPool, readWriterConfig } from './writerDb.js';
import { createLogAuditSink } from './admin.audit.js';
import { createUploadHandlers, createUploadStore, readUploadConfig } from './admin.upload.js';
import { createPricingAdminService } from './pricing.service.js';
import { planCreate, planIdParam, planUpdate } from './pricing.schemas.js';
import {
  auctionIdSchema, auctionListSchema, bankListSchema, blogListSchema, mediaListSchema, noQuerySchema, paymentListSchema, purchaseEventsSchema, purchaseListSchema,
  rangeQuerySchema, reportQuerySchema, userIdSchema, userListSchema,
} from './admin.schemas.js';

const READ_METHODS = new Set(['GET', 'HEAD']);
/** Add = POST, Edit = PATCH. There is no DELETE (or PUT) route: those methods get 405 before anything else runs. */
const WRITE_METHODS = new Set(['POST', 'PATCH']);
/** auctionhub_admins.role values. All may read the panel; only ADMIN and SUPER_ADMIN may add or edit. */
const ADMIN_ROLES = new Set(['VIEWER', 'ADMIN', 'SUPER_ADMIN']);
const WRITE_ROLES = new Set(['ADMIN', 'SUPER_ADMIN']);
/** Subscription prices are the owner's decision: only SUPER_ADMIN may add or edit pricing plans. */
const PRICING_ROLES = new Set(['SUPER_ADMIN']);
/** Admin accounts (/admins): SUPER_ADMIN only, reading included. */
const MANAGEMENT_ROLES = new Set(['SUPER_ADMIN']);

/** Hosts allowed in absolute image/notice links: ADMIN_MEDIA_HOSTS plus the MEDIA_BASE_URL host. */
function mediaHosts(e = process.env) {
  const list = String(e.ADMIN_MEDIA_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  try { if (env.mediaBaseUrl) list.push(new URL(env.mediaBaseUrl).hostname.toLowerCase()); } catch { /* not a URL */ }
  return [...new Set(list)];
}

/** Raw database spellings of a canonical city (e.g. Kanchipuram → ["Kanchipuram", "Kancheepuram"]). */
async function cityVariants(city) {
  const { cities } = await getFilterOptions();
  return cities.find((c) => c.value === canonicalCity(city))?.variants ?? [];
}

/**
 * /api/admin/*: the admin panel's API. Read-only.
 *
 * Every request passes, in this order:
 *   1. per-IP rate limit                    → 429 RATE_LIMITED
 *   2. requireAdminSession: the HttpOnly `ah_admin` cookie, the admin reloaded from `auctionhub_admins` on every
 *      request (status, lock-out, session_version, forced password change). NOT the shared `users` table and NOT
 *      the public site's tokens (owner decision 25 Dec 2026; docs/admin-auth.md)
 *        → 401 ADMIN_SESSION_REQUIRED/EXPIRED · 403 ADMIN_DISABLED/ADMIN_PASSWORD_CHANGE_REQUIRED · 423 · 503 ADMIN_AUTH_UNAVAILABLE
 *   3. role from that row: VIEWER, ADMIN and SUPER_ADMIN all get `admin:read` while the panel is read-only → 403 ADMIN_REQUIRED otherwise
 *   4. GET/HEAD, or POST/PATCH for Add/Edit  → 405 METHOD_NOT_ALLOWED for everything else (DELETE, PUT: no delete exists)
 *   5. owner approval ADMIN_PANEL_APPROVED   → 503 ADMIN_UNAVAILABLE
 *   6. per-admin rate limit                  → 429 RATE_LIMITED
 *   7. access log line: admin id, method, path, status. No query string, body or personal data.
 *   /admins (admin accounts): role SUPER_ADMIN for every method → 403 SUPER_ADMIN_REQUIRED · changes also need CSRF,
 *      ADMIN_MANAGEMENT_APPROVED (→ 503 ADMIN_MANAGEMENT_DISABLED) and their own rate limit. Handled before step 8.
 *   8. POST/PATCH only (Add/Edit, docs/admin-add-edit-plan.md): role ADMIN or SUPER_ADMIN → 403 ADMIN_WRITE_FORBIDDEN
 *      · CSRF + Origin → 403 CSRF_INVALID / ORIGIN_NOT_ALLOWED · ADMIN_WRITES_APPROVED → 503 ADMIN_WRITES_DISABLED
 *      · restricted writer account (writerDb.js: never hado, no DELETE) → 503 ADMIN_WRITER_UNAVAILABLE · write rate limit
 *
 * Every dependency is injectable for tests:
 *   { adminAuthService, adminAuthCfg, adminService, insightsService, writeService, writerCheck, mediaHosts, audit, adminCfg, authCfg,
 *     checks, log, limits, devPreviewCfg, devPreview }.
 *
 * Development only: /dev/* (devPreview.js) is mounted BEFORE step 2 when, and only when, ADMIN_DEV_PREVIEW=true,
 * NODE_ENV=development and TRUST_PROXY is off. It serves the same read routes to localhost without sign-in,
 * and NEVER writes: every non-GET there is 405.
 * Otherwise /dev/* is just another admin path and gets 401 from step 2.
 */
export function createAdminRouter(overrides = {}) {
  const authCfg = overrides.authCfg ?? readAuthConfig();
  const adminCfg = overrides.adminCfg ?? readAdminConfig();
  const adminAuthCfg = overrides.adminAuthCfg ?? readAdminAuthConfig();
  const adminAuth = overrides.adminAuthService ?? createDefaultAdminAuthService(adminAuthCfg);
  const service = overrides.adminService ?? createAdminService({
    cfg: adminCfg,
    auctions: createAdminAuctionRepository(query),
    // Auctions2.0 members only (auctionhub_users); Premium from Auctions2.0 orders in the modes the site counts now.
    users: createAdminUserRepository(() => getAuthPool(authCfg), { legacyTimeZone: authCfg.legacyTimeZone, premiumModes: () => authCfg.paidModesFor(0) }),
    getCityVariants: cityVariants,
    getPlaceholders: getPlaceholderImages,
  });
  const log = overrides.log ?? ((line) => console.info(line));
  // Plans, payments and saved auctions read through the restricted auctionhub_admin_ro account once configured
  // (ADMIN_READ_DB_*); until then through the main read pool, as before.
  const accountQuery = overrides.accountQuery ?? createAccountQuery({ fallback: query, log });
  const insights = overrides.insightsService ?? createInsightsService({ repo: createInsightsRepository(query, { accountQuery, premiumModes: () => authCfg.paidModesFor(0) }), getPlaceholders: getPlaceholderImages });
  const purchases = overrides.purchasesService ?? createPurchasesService({ query: accountQuery });
  const devCfg = overrides.devPreviewCfg ?? readDevPreviewConfig();
  const checks = overrides.checks ?? {
    registration: memoizeTtl(() => checkRegistrationPrerequisites({ cfg: authCfg, getPool: getAuthPool }), 30_000),
    passwordReset: memoizeTtl(() => checkPasswordResetPrerequisites({ cfg: authCfg, getPool: getAuthPool }), 30_000),
  };
  const limits = { perIp: 300, perAdmin: 600, directory: 120, writes: 60, ...overrides.limits };
  const writerCfg = overrides.writeService ? null : readWriterConfig();
  /** → [] when the restricted writer account is usable (never hado, no DELETE, only the 4 tables). */
  const writerCheck = overrides.writerCheck ?? createWriterCheck({ cfg: writerCfg ?? readWriterConfig() });
  const writes = overrides.writeService ?? createWriteService({
    getPool: () => getWriterPool(writerCfg),
    // Edit forms load through the READ ONLY pool; only saves use the writer.
    readQuery: { query: async (sql, params) => [await query(sql, params)] },
    clearCaches: () => { clearCache(); noticeIndex.invalidate(); },
    audit: overrides.audit ?? createLogAuditSink(log),
  });
  const pricing = overrides.pricingService ?? createPricingAdminService({
    getPool: () => getWriterPool(writerCfg ?? readWriterConfig()),
    readQuery: { query: async (sql, params) => [await query(sql, params)] },
    audit: overrides.audit ?? createLogAuditSink(log),
  });
  const management = overrides.adminManagementService ?? createAdminManagementService({
    cfg: adminAuthCfg, repo: createAdminRepository(() => getAdminPool(adminAuthCfg)), audit: overrides.audit ?? createLogAuditSink(log),
  });
  const schemas = createWriteSchemas({ mediaHosts: overrides.mediaHosts ?? mediaHosts() });
  /** Photo and notice uploads: ADMIN_UPLOADS_DIR, never UPLOADS_DIR (admin.upload.js). Off until that folder is set. */
  const uploads = overrides.uploadStore ?? createUploadStore(readUploadConfig());
  const uploadsReady = () => uploads.problems().then((p) => p.length === 0).catch(() => false);
  /** Why this admin can or can't save: drives the session's features and the forms' disabled state. */
  const writeAccess = async (admin) => {
    const role = WRITE_ROLES.has(admin?.role);
    const pricingApproved = adminCfg.pricingWritesApproved === true;
    const writerReady = adminCfg.writesApproved || pricingApproved ? (await writerCheck()).length === 0 : false;
    return {
      writes: adminCfg.writesApproved && role && writerReady, writesApproved: adminCfg.writesApproved, writeRole: role, writerReady,
      // Pricing plans: their own switch (ADMIN_PRICING_WRITES_APPROVED) and SUPER_ADMIN only.
      pricingWrites: pricingApproved && PRICING_ROLES.has(admin?.role) && writerReady, pricingWritesApproved: pricingApproved,
      // File uploads also need their own folder; without it admins can still link files already on the media server.
      uploads: adminCfg.writesApproved && role && writerReady && await uploadsReady(),
    };
  };

  /** Which features are switched on. Booleans only: no secrets, hosts or account names. */
  const settings = async () => {
    const ready = (fn) => fn().then((m) => m.length === 0).catch(() => false);
    const [registration, passwordReset] = await Promise.all([ready(checks.registration), ready(checks.passwordReset)]);
    return {
      adminPanel: { enabled: adminCfg.panelApproved, writesEnabled: adminCfg.writesApproved, pricingWritesEnabled: adminCfg.pricingWritesApproved === true, uploadsConfigured: await uploadsReady(), deleteEnabled: false },
      userDirectory: { enabled: adminCfg.userDirectoryApproved },
      notifications: { enabled: false },
      adminAuth: { idleMinutes: Math.round(adminAuthCfg.jwt.idleTtlSec / 60), maxHours: Math.round(adminAuthCfg.jwt.absoluteTtlSec / 3600) },
      auth: { signIn: true, registration, passwordReset, accessTokenMinutes: Math.round(authCfg.jwt.accessTtlSec / 60), refreshTokenDays: authCfg.refreshTtlDays, rememberMeDays: authCfg.rememberMeTtlDays },
      publicSite: { mediaConfigured: Boolean(env.mediaBaseUrl), detailsLoginGate: env.detailsLoginGate, bankContactDetailsPublic: env.showBankContactDetails },
      database: { auctionReadsReadOnly: env.db.readOnly },
    };
  };

  /**
   * The panel's read routes. Registered on the signed-in router below and, in development preview only, on /dev.
   * `service` is the auction/user service: the preview passes one whose user directory is always off.
   */
  const registerReadRoutes = (r, service, directoryLimiter) => {
    r.get('/dashboard', validate(rangeQuerySchema), asyncHandler(async (req, res) => ok(res, await service.dashboard(req.valid.query))));

    r.get('/auctions', validate(auctionListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await service.listAuctions(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/auctions/:id', noQuery, validate(auctionIdSchema, 'params'), asyncHandler(async (req, res) => ok(res, await service.getAuction(req.valid.params.id))));
    /** Stored values exactly as they are (plus the updated_at version) for the Edit form. Read-only pool. */
    r.get('/auctions/:id/record', noQuery, validate(idParam, 'params'), asyncHandler(async (req, res) => ok(res, await writes.auctionRecord(req.valid.params.id))));

    r.get('/banks', validate(bankListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await service.banks(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/categories', noQuery, asyncHandler(async (_req, res) => ok(res, await service.categories())));
    r.get('/reports', validate(reportQuerySchema), asyncHandler(async (req, res) => ok(res, await service.report(req.valid.query))));

    /** Counts only (owner decision 25 Dec 2026): available without ADMIN_USER_DIRECTORY_APPROVED. Never names, emails or phones. */
    r.get('/users/stats', noQuery, asyncHandler(async (_req, res) => ok(res, await service.userStats())));
    r.get('/users', directoryLimiter, validate(userListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await service.listUsers(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/users/:id', directoryLimiter, noQuery, validate(userIdSchema, 'params'), asyncHandler(async (req, res) => ok(res, await service.getUser(req.valid.params.id))));

    /** No notification store exists. Contract for when one is approved: backend/docs/admin-panel.md §Notifications. */
    r.get('/notifications', (_req, _res, next) => next(ApiError.unavailable(
      "Admin notifications aren't available yet. No notification store has been approved, so there is nothing to show.",
      'ADMIN_NOTIFICATIONS_UNAVAILABLE',
    )));

    // ---- read-only insights: plan status, payments, media, saved auctions, blogs (admin.insights.js) ----
    r.get('/platform', noQuery, asyncHandler(async (_req, res) => ok(res, await insights.platform())));
    r.get('/subscriptions', noQuery, asyncHandler(async (_req, res) => ok(res, await insights.subscriptions())));
    r.get('/payments/summary', noQuery, asyncHandler(async (_req, res) => ok(res, await insights.paymentSummary())));
    r.get('/payments', validate(paymentListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await insights.payments(req.valid.query);
      ok(res, items, meta);
    }));
    // ---- purchases made on this site: TEST and LIVE always apart (admin.purchases.js) ----
    r.get('/purchases/summary', noQuery, asyncHandler(async (_req, res) => ok(res, await purchases.summary())));
    r.get('/purchases/events', validate(purchaseEventsSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await purchases.events(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/purchases', validate(purchaseListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await purchases.list(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/media/summary', noQuery, asyncHandler(async (_req, res) => ok(res, await insights.mediaSummary())));
    r.get('/media', validate(mediaListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await insights.media(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/saved', noQuery, asyncHandler(async (_req, res) => ok(res, await insights.saved())));
    r.get('/blogs', validate(blogListSchema), asyncHandler(async (req, res) => {
      const { items, meta } = await insights.blogs(req.valid.query);
      ok(res, items, meta);
    }));
    r.get('/blogs/:id', noQuery, validate(idParam, 'params'), asyncHandler(async (req, res) => ok(res, await writes.blogRecord(req.valid.params.id))));
  };
  const noQuery = validate(noQuerySchema);
  const directoryLimiterFor = (idOf) => createRateLimiter({
    windowMs: 15 * 60_000, limit: limits.directory, keyGenerator: (req) => `admin-users:${idOf(req)}`, message: 'Too many user-directory requests. Please wait a few minutes.',
  });

  const router = Router();
  router.use(privateNoStore);
  router.use(createRateLimiter({ windowMs: 15 * 60_000, limit: limits.perIp, message: 'Too many requests. Please slow down.' }));
  if (devCfg.requested && !overrides.devPreviewCfg) {
    console.warn(devCfg.enabled
      ? '[admin] DEVELOPMENT PREVIEW ON: /api/admin/dev/* serves read-only panel data to this computer without admin sign-in. Never set ADMIN_DEV_PREVIEW in production.'
      : `[admin] ADMIN_DEV_PREVIEW ignored: ${devCfg.refused.join('; ')}.`);
  }
  if (devCfg.enabled) {
    router.use('/dev', createDevPreviewRouter({
      adminService: overrides.devAdminService ?? createAdminService({
        cfg: { ...adminCfg, userDirectoryApproved: false },
        auctions: createAdminAuctionRepository(query),
        // Counts only, through the READ ONLY pool. The directory methods are never reached: it is always off here.
        users: createAdminUserRepository(() => ({ query: async (sql, params) => [await query(sql, params)] })),
        getCityVariants: cityVariants,
        getPlaceholders: getPlaceholderImages,
      }),
      registerReadRoutes, directoryLimiterFor, settings, insights, log, limits, devPreview: overrides.devPreview,
    }));
  }
  router.use(cookieParser());
  router.use(requireAdminSession(adminAuth));
  router.use((req, _res, next) => (ADMIN_ROLES.has(req.admin?.role) ? next() : next(ApiError.forbidden('Administrator access is required.', 'ADMIN_REQUIRED'))));
  router.use((req, _res, next) => (READ_METHODS.has(req.method) || WRITE_METHODS.has(req.method)
    ? next()
    : next(new ApiError(405, 'Deleting is not available in the admin panel. Unlist an auction to hide it instead.', undefined, 'METHOD_NOT_ALLOWED'))));
  router.use((_req, _res, next) => (adminCfg.panelApproved
    ? next()
    : next(ApiError.unavailable("The admin panel isn't enabled yet. It is waiting for the owner's approval (ADMIN_PANEL_APPROVED).", 'ADMIN_UNAVAILABLE'))));
  router.use(createRateLimiter({
    windowMs: 15 * 60_000, limit: limits.perAdmin, keyGenerator: (req) => `admin:${req.admin.id}`, message: 'Too many admin requests. Please wait a few minutes.',
  }));
  router.use((req, res, next) => {
    res.on('finish', () => log(`[admin] admin=${req.admin.id} ${req.method} ${req.baseUrl}${req.path} → ${res.statusCode}`));
    next();
  });
  /** Who is signed in and what the panel may show. The frontend's AdminRoute relies on this, never on stored values. */
  router.get('/session', noQuery, asyncHandler(async (req, res) => {
    const access = await writeAccess(req.admin);
    ok(res, {
      admin: publicAdmin(req.admin),
      permissions: ['admin:read', ...(adminCfg.userDirectoryApproved ? ['users:read'] : []), ...(access.writes ? ['auctions:write', 'media:write', 'blogs:write'] : []), ...(access.pricingWrites ? ['pricing:write'] : []),
        ...(MANAGEMENT_ROLES.has(req.admin.role) ? ['admins:read', ...(adminCfg.managementApproved === true ? ['admins:manage'] : [])] : [])],
      features: { userDirectory: adminCfg.userDirectoryApproved, notifications: false, ...access, adminManagement: MANAGEMENT_ROLES.has(req.admin.role) && adminCfg.managementApproved === true, delete: false },
    });
  }));

  // ---- Admin accounts (SUPER_ADMIN only). Its own checks; it never reaches the auction writer below. ----
  const adminsRouter = Router();
  adminsRouter.use((req, _res, next) => (MANAGEMENT_ROLES.has(req.admin.role)
    ? next()
    : next(ApiError.forbidden('Only SUPER_ADMIN accounts can manage admin accounts.', 'SUPER_ADMIN_REQUIRED'))));
  adminsRouter.get('/', noQuery, asyncHandler(async (_req, res) => ok(res, await management.list())));
  adminsRouter.use((req, res, next) => (READ_METHODS.has(req.method) ? next() : validate(noQuerySchema)(req, res, next)));
  adminsRouter.use((req, res, next) => (READ_METHODS.has(req.method) ? next() : (overrides.csrf ?? requireCsrf(adminAuthCfg.corsOrigins))(req, res, next)));
  adminsRouter.use((req, _res, next) => (READ_METHODS.has(req.method) || adminCfg.managementApproved === true
    ? next()
    : next(ApiError.unavailable("Managing admin accounts is switched off. It is waiting for the owner's approval (ADMIN_MANAGEMENT_APPROVED). Nothing was changed.", 'ADMIN_MANAGEMENT_DISABLED'))));
  const managementLimiter = createRateLimiter({
    windowMs: 15 * 60_000, limit: limits.management ?? 30, keyGenerator: (req) => `admin-manage:${req.admin.id}`, message: 'Too many account changes in a short time. Please wait a few minutes.',
  });
  adminsRouter.use((req, res, next) => (READ_METHODS.has(req.method) ? next() : managementLimiter(req, res, next)));
  adminsRouter.post('/', validate(adminCreateSchema, 'body'), asyncHandler(async (req, res) => created(res, await management.create(req.admin, req.valid.body))));
  adminsRouter.patch('/:id/role', validate(adminIdParam, 'params'), validate(adminRoleSchema, 'body'),
    asyncHandler(async (req, res) => ok(res, await management.setRole(req.admin, req.valid.params.id, req.valid.body.role))));
  adminsRouter.patch('/:id/status', validate(adminIdParam, 'params'), validate(adminStatusSchema, 'body'),
    asyncHandler(async (req, res) => ok(res, await management.setStatus(req.admin, req.valid.params.id, req.valid.body.status, req.valid.body.reason))));
  adminsRouter.use((req, _res, next) => next(ApiError.notFound(`No admin-account route exists at ${req.method} ${req.baseUrl}${req.path}.`, 'NOT_FOUND')));
  router.use('/admins', adminsRouter);

  // ---- Add and Edit (POST/PATCH). Every check runs before any route, so an unknown path still can't skip them. ----
  const writeRouter = Router();
  writeRouter.use(validate(noQuerySchema));
  writeRouter.use((req, _res, next) => (WRITE_ROLES.has(req.admin.role)
    ? next()
    : next(ApiError.forbidden('Only ADMIN and SUPER_ADMIN accounts can add or edit records.', 'ADMIN_WRITE_FORBIDDEN'))));
  writeRouter.use(overrides.csrf ?? requireCsrf(adminAuthCfg.corsOrigins));
  // Pricing plans have their own approval; everything else (auctions, media, blogs) needs ADMIN_WRITES_APPROVED.
  // Neither switch opens the other's routes.
  writeRouter.use((req, _res, next) => {
    if (req.path === '/pricing' || req.path.startsWith('/pricing/')) {
      return adminCfg.pricingWritesApproved === true ? next()
        : next(ApiError.unavailable("Changing pricing plans is switched off. It is waiting for the owner's approval (ADMIN_PRICING_WRITES_APPROVED). Nothing was saved.", 'PRICING_WRITES_DISABLED'));
    }
    return adminCfg.writesApproved ? next()
      : next(ApiError.unavailable("Adding and editing are switched off. They are waiting for the owner's approval (ADMIN_WRITES_APPROVED). Nothing was saved.", 'ADMIN_WRITES_DISABLED'));
  });
  writeRouter.use(asyncHandler(async (_req, _res, next) => {
    if ((await writerCheck()).length) {
      throw ApiError.unavailable('The restricted database account for admin changes is not set up correctly, so nothing can be saved.', 'ADMIN_WRITER_UNAVAILABLE');
    }
    next();
  }));
  writeRouter.use(createRateLimiter({
    windowMs: 15 * 60_000, limit: limits.writes, keyGenerator: (req) => `admin-write:${req.admin.id}`, message: 'Too many changes in a short time. Please wait a few minutes.',
  }));
  const mediaBody = (method) => (req, res, next) => validate(method === 'add' ? schemas.mediaAdd(req.valid.params.kind === 'images' ? 'image' : 'notice')
    : schemas.mediaUpdate(req.valid.params.kind === 'images' ? 'image' : 'notice'), 'body')(req, res, next);
  writeRouter.post('/auctions', validate(schemas.auctionCreate, 'body'), asyncHandler(async (req, res) => created(res, await writes.createAuction(req.admin, req.valid.body))));
  writeRouter.patch('/auctions/:id', validate(idParam, 'params'), validate(schemas.auctionUpdate, 'body'),
    asyncHandler(async (req, res) => ok(res, await writes.updateAuction(req.admin, req.valid.params.id, req.valid.body))));
  writeRouter.post('/auctions/:id/:kind', validate(mediaKindParam, 'params'), mediaBody('add'),
    asyncHandler(async (req, res) => created(res, await writes.addMedia(req.admin, req.valid.params.id, req.valid.params.kind, req.valid.body.url))));
  writeRouter.patch('/auctions/:id/:kind', validate(mediaKindParam, 'params'), mediaBody('update'),
    asyncHandler(async (req, res) => ok(res, await writes.updateMedia(req.admin, req.valid.params.id, req.valid.params.kind, req.valid.body))));
  writeRouter.post('/uploads/:kind', validate(uploadKindParam, 'params'),
    ...createUploadHandlers({ store: uploads, audit: overrides.audit ?? createLogAuditSink(log) }));
  writeRouter.post('/blogs', validate(schemas.blogCreate, 'body'), asyncHandler(async (req, res) => created(res, await writes.createBlog(req.admin, req.valid.body))));
  writeRouter.patch('/blogs/:id', validate(idParam, 'params'), validate(schemas.blogUpdate, 'body'),
    asyncHandler(async (req, res) => ok(res, await writes.updateBlog(req.admin, req.valid.params.id, req.valid.body))));
  const pricingRole = (req, _res, next) => (PRICING_ROLES.has(req.admin.role)
    ? next()
    : next(ApiError.forbidden('Only SUPER_ADMIN accounts can add or edit pricing plans.', 'PRICING_WRITE_FORBIDDEN')));
  writeRouter.post('/pricing/plans', pricingRole, validate(planCreate, 'body'),
    asyncHandler(async (req, res) => created(res, await pricing.create(req.admin, req.valid.body))));
  writeRouter.patch('/pricing/plans/:id', pricingRole, validate(planIdParam, 'params'), validate(planUpdate, 'body'),
    asyncHandler(async (req, res) => ok(res, await pricing.update(req.admin, Number(req.valid.params.id), req.valid.body))));
  writeRouter.use((req, _res, next) => next(ApiError.notFound(`No admin change exists at ${req.method} ${req.baseUrl}${req.path}.`, 'NOT_FOUND')));
  router.use((req, res, next) => (WRITE_METHODS.has(req.method) ? writeRouter(req, res, next) : next()));

  registerReadRoutes(router, service, directoryLimiterFor((req) => req.admin.id));

  /** Every pricing plan, including disabled and hidden ones. Any admin role may view; only SUPER_ADMIN may change. */
  router.get('/pricing/plans', noQuery, asyncHandler(async (_req, res) => ok(res, await pricing.list())));

  router.get('/settings', noQuery, asyncHandler(async (_req, res) => ok(res, await settings())));

  return router;
}

/**
 * DEVELOPMENT ONLY (devPreview.js). Mounted by createAdminRouter only when readDevPreviewConfig() allows it.
 * Loopback + localhost Host + no proxy headers → GET/HEAD only → rate limit → log → the same read routes.
 */
function createDevPreviewRouter({ adminService, registerReadRoutes, directoryLimiterFor, settings, insights, log, limits, devPreview = {} }) {
  const r = Router();
  r.use(devPreviewGuard(devPreview));
  r.use((req, _res, next) => (READ_METHODS.has(req.method)
    ? next()
    : next(new ApiError(405, 'The development preview is read-only. Nothing can be changed from it.', undefined, 'METHOD_NOT_ALLOWED'))));
  r.use(createRateLimiter({ windowMs: 15 * 60_000, limit: limits.perAdmin, keyGenerator: () => 'admin-dev-preview', message: 'Too many preview requests. Please wait a few minutes.' }));
  r.use((req, res, next) => {
    res.on('finish', () => log(`[admin] dev-preview ${req.method} ${req.baseUrl}${req.path} → ${res.statusCode}`));
    next();
  });
  const noQuery = validate(noQuerySchema);
  r.get('/session', noQuery, (_req, res) => ok(res, DEV_PREVIEW_SESSION));
  registerReadRoutes(r, adminService, directoryLimiterFor(() => 'dev-preview'));
  r.get('/settings', noQuery, asyncHandler(async (_req, res) => ok(res, {
    ...await settings(),
    devPreview: { enabled: true, localOnly: true, writes: false, reason: 'The development preview has no signed-in admin, so it can never save.' },
    adminAccounts: { tableExists: await insights.adminTableExists() },
  })));
  return r;
}

export default createAdminRouter;
