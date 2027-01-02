import { Router } from 'express';
import cookieParser from 'cookie-parser';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { noStore } from '../middleware/cacheControl.js';
import { adminCookieOptions, requireAdminSession } from '../middleware/requireAdminSession.js';
import { issueCsrf, requireCsrf } from '../auth/csrf.js';
import { memoizeTtl } from '../utils/cache.js';
import { created, ok, noContent } from '../utils/response.js';
import { ADMIN_COOKIE, readAdminAuthConfig } from './adminAuth.config.js';
import { adminChangePasswordSchema, adminLoginSchema, adminSetupSchema } from './adminAuth.schemas.js';
import { createAdminSetupService } from './adminSetup.service.js';
import { checkAdminAuthPrerequisites } from './prerequisites.js';
import { getAdminPool } from './adminDb.js';
import { createAdminRepository } from './adminAuth.repository.js';
import { createAdminAuthService, publicAdmin } from './adminAuth.service.js';
import { createLogAuditSink } from '../admin/admin.audit.js';

/** Default wiring: restricted admin pool, prerequisites cached 30 s. Overridable for tests. */
export function createDefaultAdminAuthService(cfg = readAdminAuthConfig(), overrides = {}) {
  return overrides.adminAuthService ?? createAdminAuthService({
    cfg,
    repo: overrides.adminRepo ?? createAdminRepository(() => getAdminPool(cfg)),
    checkPrerequisites: overrides.checkAdminPrerequisites ?? memoizeTtl(() => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }), 30_000),
    now: overrides.now,
    audit: overrides.audit ?? createLogAuditSink(overrides.log),
  });
}

/**
 * /api/admin/auth: independent Admin Panel sign-in (docs/admin-auth.md). Mounted BEFORE /api/admin.
 *
 *   GET  /status           { available, waitingFor? }
 *   GET  /csrf             sets ah_csrf, returns { csrfToken }
 *   POST /login            { email, password } → 200 { admin, mustChangePassword, expiresAt, absoluteExpiresAt } + ah_admin cookie
 *   GET  /session          → 200 same shape, 401 / 403 / 423 / 503
 *   POST /logout           → 204, ends every session of this admin
 *   POST /change-password  { currentPassword, password, confirmPassword } → 200, new cookie
 *   GET  /setup            X-Admin-Setup-Key → { open }: first-time setup of the SUPER_ADMIN (adminSetup.service.js)
 *   POST /setup            same header, { fullName, email, password, confirmPassword } → 201 { admin, nextStep: 'LOGIN' }
 *                          · 403 ADMIN_SETUP_CLOSED for good once an admin exists. No session is created.
 * Every POST needs CSRF (X-CSRF-Token matching the ah_csrf cookie) and an allowed Origin.
 */
export function createAdminAuthRouter(overrides = {}) {
  const cfg = overrides.cfg ?? readAdminAuthConfig();
  const service = createDefaultAdminAuthService(cfg, overrides);
  const csrf = requireCsrf(cfg.corsOrigins);
  const lr = cfg.loginRateLimit;
  const ipLimiter = createRateLimiter({ windowMs: lr.windowMs, limit: lr.perIp, message: 'Too many sign-in attempts. Please wait a few minutes.' });
  const emailLimiter = createRateLimiter({
    windowMs: lr.windowMs, limit: lr.perEmail, message: 'Too many sign-in attempts for this account. Please wait a few minutes.',
    keyGenerator: (req) => `admin-email:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254)}`,
  });
  const changeLimiter = createRateLimiter({ windowMs: 15 * 60_000, limit: 10, message: 'Too many attempts. Please wait a few minutes.' });
  const setup = overrides.adminSetupService ?? createAdminSetupService({
    cfg,
    repo: overrides.adminRepo ?? createAdminRepository(() => getAdminPool(cfg)),
    checkPrerequisites: overrides.checkAdminPrerequisites ?? memoizeTtl(() => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }), 30_000),
    log: overrides.log,
    audit: overrides.audit ?? createLogAuditSink(overrides.log),
  });
  const sr = cfg.setupRateLimit;
  const setupCheckLimiter = createRateLimiter({ windowMs: sr.windowMs, limit: sr.check, message: 'Too many attempts. Please wait a few minutes.' });
  const setupLimiter = createRateLimiter({ windowMs: sr.windowMs, limit: sr.create, message: 'Too many attempts. Please wait a few minutes.' });
  const setupKey = (req) => String(req.get('x-admin-setup-key') ?? '').slice(0, 256);
  const setSession = (res, s) => res.cookie(ADMIN_COOKIE, s.token, adminCookieOptions(s.maxAgeMs));
  const body = ({ admin, mustChangePassword, expiresAt, absoluteExpiresAt }) => ({ admin, mustChangePassword, expiresAt, absoluteExpiresAt });

  const router = Router();
  router.use(cookieParser());
  router.use(noStore);

  router.get('/status', asyncHandler(async (_req, res) => {
    const missing = await service.ready().then(() => [], (e) => (e.code === 'ADMIN_AUTH_UNAVAILABLE' ? (e.details ?? [{}]) : Promise.reject(e)));
    ok(res, { available: missing.length === 0, waitingFor: cfg.isProd ? undefined : missing.map((m) => m.issue).filter(Boolean) });
  }));
  router.get('/csrf', issueCsrf);

  router.get('/setup', setupCheckLimiter, asyncHandler(async (req, res) => ok(res, { open: await setup.isOpen(setupKey(req)) })));
  // The key is checked before the body, so without it nobody can even probe the form's rules.
  router.post('/setup', setupLimiter, csrf, asyncHandler(async (req, _res, next) => {
    if (!(await setup.isOpen(setupKey(req)))) throw ApiError.forbidden('Admin setup is closed.', 'ADMIN_SETUP_CLOSED');
    next();
  }), validate(adminSetupSchema, 'body'), asyncHandler(async (req, res) => {
    created(res, await setup.create(setupKey(req), req.valid.body));
  }));

  router.post('/login', ipLimiter, csrf, emailLimiter, validate(adminLoginSchema, 'body'), asyncHandler(async (req, res) => {
    const result = await service.login(req.valid.body);
    setSession(res, result);
    ok(res, body(result));
  }));

  router.get('/session', requireAdminSession(service, { allowPasswordChange: true }), (req, res) => {
    ok(res, { admin: publicAdmin(req.admin), mustChangePassword: req.adminSession.mustChangePassword, expiresAt: req.adminSession.expiresAt, absoluteExpiresAt: req.adminSession.absoluteExpiresAt });
  });

  router.post('/logout', csrf, asyncHandler(async (req, res) => {
    // Logging out never fails for the user: a missing, expired or unverifiable session just clears the cookie.
    const token = req.cookies?.[ADMIN_COOKIE];
    if (token) {
      const current = await service.authenticate(token).catch(() => null);
      if (current) await service.logout(current.admin);
    }
    res.clearCookie(ADMIN_COOKIE, adminCookieOptions());
    noContent(res);
  }));

  router.post('/change-password', changeLimiter, csrf, requireAdminSession(service, { allowPasswordChange: true }),
    validate(adminChangePasswordSchema, 'body'), asyncHandler(async (req, res) => {
      const result = await service.changePassword(req.admin, req.valid.body);
      setSession(res, result);
      ok(res, body(result));
    }));

  return router;
}
