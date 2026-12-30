import { Router } from 'express';
import cookieParser from 'cookie-parser';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { noStore } from '../middleware/cacheControl.js';
import { memoizeTtl } from '../utils/cache.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { readAuthConfig } from './auth.config.js';
import { registerSchema, loginSchema, emailOnlySchema, tokenSchema, resetPasswordSchema, verifyEmailSchema, resendVerificationSchema } from './auth.schemas.js';
import { createCaptchaService } from './captcha.service.js';
import { createSmtpMailer } from './smtp.mailer.js';
import { ApiError } from '../utils/ApiError.js';
import { issueCsrf, requireCsrf } from './csrf.js';
import { ACCOUNT_CHANGES_ENABLED, requireAccountChanges } from './features.js';
import { getAuthPool } from './authDb.js';
import { checkRegistrationPrerequisites, checkVerificationPrerequisites, checkSessionPrerequisites, checkPasswordResetPrerequisites } from './prerequisites.js';
import { createSessionRepository } from './session.repository.js';
import { createSessionService } from './session.service.js';
import { createTokenService } from './token.service.js';
import { createAccountRepository } from './account.repository.js';
import { createRegistrationService } from './registration.service.js';
import { ok, created, noContent } from '../utils/response.js';

/** Prerequisite results are reused for 30 s so a burst of requests doesn't re-run SHOW GRANTS each time. */
const cached = memoizeTtl;

/** No mail provider is integrated yet; password-reset prerequisites stop requests before this is reached. */
const unconfiguredMailer = {
  async sendPasswordResetEmail() { throw new Error('Email delivery is not configured'); },
};

export const REFRESH_COOKIE = 'ah_rt';
const refreshCookieOptions = (maxAgeMs) => ({
  httpOnly: true, secure: true, sameSite: 'strict', path: '/api/auth', ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
});

/** Default wiring for sessions: restricted pool, prerequisite checks cached for 30 s, lazily built JWT signer. */
export function createDefaultSessionService(cfg = readAuthConfig(), overrides = {}) {
  let tokenService;
  return createSessionService({
    cfg,
    repo: overrides.sessionRepo ?? createSessionRepository(() => getAuthPool(cfg), { legacyTimeZone: cfg.legacyTimeZone, paidModesFor: cfg.paidModesFor, otherPremiumVerified: cfg.otherPremiumVerified }),
    tokens: overrides.tokens ?? (() => (tokenService ??= createTokenService(cfg))),
    checkPrerequisites: overrides.checkSessionPrerequisites
      ?? cached(() => checkSessionPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
    checkResetPrerequisites: overrides.checkResetPrerequisites
      ?? cached(() => checkPasswordResetPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
    mailer: overrides.mailer ?? unconfiguredMailer,
  });
}

/** One captcha store per process (the app builds this router once); swept every 15 minutes like the other application. */
let captchaSingleton;
export function sharedCaptcha() {
  if (!captchaSingleton) {
    captchaSingleton = createCaptchaService();
    setInterval(() => captchaSingleton.prune(), 15 * 60_000).unref();
  }
  return captchaSingleton;
}

const limiter = (windowMs, limit, message, keyGenerator) => createRateLimiter({ windowMs, limit, message, keyGenerator });

/**
 * Builds the /api/auth router. Every dependency can be injected (tests use mocks; nothing touches MySQL).
 *
 * POST /api/auth/register  body { fullName, email, password, confirmPassword, captchaId, captchaAnswer } (strict)
 *   201 { success, data: { message, nextStep: 'LOGIN', email } }: no session and no email; the member can log in at once
 *   400 CAPTCHA_INVALID
 *   400 VALIDATION_ERROR (details: [{ field, issue }]) · 403 CSRF_INVALID / ORIGIN_NOT_ALLOWED
 *   403 REGISTRATION_CLOSED (not open to the public yet, and the email isn't invited)
 *   409 ACCOUNT_EXISTS · 429 RATE_LIMITED · 503 REGISTRATION_UNAVAILABLE / DATABASE_UNAVAILABLE
 */
export function createAuthRouter(overrides = {}) {
  const cfg = overrides.cfg ?? readAuthConfig();
  const checks = {
    registration: overrides.checkPrerequisites ?? cached(() => checkRegistrationPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
    // Optional email verification only; never part of registration or sign-in. Not needed by /status.
    verification: overrides.checkVerificationPrerequisites ?? cached(() => checkVerificationPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
    session: overrides.checkSessionPrerequisites ?? cached(() => checkSessionPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
    reset: overrides.checkResetPrerequisites ?? cached(() => checkPasswordResetPrerequisites({ cfg, getPool: getAuthPool }), 30_000),
  };
  const service = overrides.registrationService ?? createRegistrationService({
    cfg,
    checkPrerequisites: checks.registration,
    checkVerificationPrerequisites: checks.verification,
    accounts: overrides.accounts ?? createAccountRepository(() => getAuthPool(cfg), { legacyTimeZone: cfg.legacyTimeZone }),
    mailer: overrides.verificationMailer ?? createSmtpMailer(cfg),
  });
  const captcha = overrides.captcha ?? sharedCaptcha();
  /** Uses up the captcha (right or wrong, as in the other application). Runs after the body is valid. */
  const requireCaptcha = (req, _res, next) => (captcha.verify(req.body?.captchaId, req.body?.captchaAnswer)
    ? next()
    : next(new ApiError(400, "The characters didn't match the picture, or it expired. Please try the new picture.",
      [{ field: 'captchaAnswer', issue: "The characters didn't match the picture." }], 'CAPTCHA_INVALID')));

  const registerLimiter = limiter(cfg.registerRateLimit.windowMs, cfg.registerRateLimit.limit, 'Too many sign-up attempts. Please try again later.');

  const sessions = overrides.sessionService
    ?? createDefaultSessionService(cfg, { ...overrides, checkSessionPrerequisites: checks.session, checkResetPrerequisites: checks.reset });
  const lr = cfg.loginRateLimit ?? { windowMs: 15 * 60_000, perIp: 10, perEmail: 5 };
  const loginIpLimiter = limiter(lr.windowMs, lr.perIp, 'Too many sign-in attempts. Please wait a few minutes.');
  const loginEmailLimiter = limiter(lr.windowMs, lr.perEmail, 'Too many sign-in attempts for this account. Please wait a few minutes.',
    (req) => `email:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 320)}`);
  const forgotLimiter = limiter(60 * 60_000, cfg.isProd ? 10 : 50, 'Too many reset requests. Please try again later.');
  const refreshLimiter = limiter(15 * 60_000, cfg.isProd ? 60 : 600, 'Too many requests. Please slow down.');
  const captchaLimiter = limiter(60_000, cfg.isProd ? 20 : 200, 'Too many requests. Please slow down.');
  const vr = cfg.verifyRateLimit ?? { windowMs: 15 * 60_000, perIp: 20, perEmail: 5 };
  // 1,000,000 possible codes and no expiry in the other application: these limits are what stop guessing.
  const verifyIpLimiter = limiter(vr.windowMs, vr.perIp, 'Too many verification attempts. Please wait a few minutes.');
  const verifyEmailLimiter = limiter(vr.windowMs, vr.perEmail, 'Too many verification attempts for this email. Please wait a few minutes.',
    (req) => `verify:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 320)}`);
  // Each resend is an email: at most one a minute per account (in the database), and these per IP and per address.
  const resendIpLimiter = limiter(15 * 60_000, cfg.isProd ? 10 : 100, 'Too many requests for a new code. Please wait a few minutes.');
  const resendEmailLimiter = limiter(15 * 60_000, cfg.isProd ? 3 : 30, 'Too many requests for a new code for this email. Please wait a few minutes.',
    (req) => `resend:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 320)}`);
  const csrf = requireCsrf(cfg.corsOrigins);
  // Password reset writes users.password_hash of an existing row, so it stays off with the other account changes.
  const accountChangesEnabled = overrides.accountChangesEnabled ?? ACCOUNT_CHANGES_ENABLED;
  const changes = requireAccountChanges(accountChangesEnabled);
  const ua = (req) => req.get('user-agent') ?? null;

  const router = Router();
  router.use(cookieParser());
  router.use(noStore);

  router.get('/csrf', issueCsrf);

  router.post(
    '/register',
    registerLimiter,
    requireCsrf(cfg.corsOrigins),
    validate(registerSchema, 'body'),
    requireCaptcha,
    asyncHandler(async (req, res) => {
      const data = await service.register(req.valid.body);
      created(res, data);
    }),
  );

  /**
   * Which account features are switched on. Booleans only in production; the prerequisite list in development.
   * The frontend uses this to show honest "not available yet" states before anyone fills in a form.
   */
  router.get('/status', asyncHandler(async (_req, res) => {
    const safe = (fn) => fn().catch(() => [{ code: 'CHECK_FAILED', message: 'the prerequisite check failed' }]);
    const [reg, ses, resetChecks] = await Promise.all([safe(checks.registration), safe(checks.session), safe(checks.reset)]);
    const turnedOff = { code: 'ACCOUNT_CHANGES_DISABLED', message: 'approval to turn on account changes (switched off in code)' };
    const reset = accountChangesEnabled ? resetChecks : [turnedOff, ...resetChecks];
    const regOpen = cfg.registration?.open ?? true;
    const invites = (cfg.registration?.allowedEmails.size ?? 0) > 0;
    const detail = (m) => (cfg.isProd ? undefined : m.map((x) => x.message));
    ok(res, {
      // inviteOnly: closed to the public, but the emails in REGISTRATION_ALLOWED_EMAILS may register.
      registration: { available: reg.length === 0 && (regOpen || invites), waitingFor: detail(reg), ...(!regOpen && invites ? { inviteOnly: true } : {}) },
      signIn: { available: ses.length === 0, waitingFor: detail(ses) },
      passwordReset: { available: reset.length === 0, waitingFor: detail(reset) },
      // Profile edit, password change and saving properties: off until separately approved (features.js).
      accountChanges: { available: accountChangesEnabled && ses.length === 0 },
    });
  }));

  /** A new picture for sign-in or registration: { id, image (data: URL), expiresInSeconds }. Never cached. */
  router.get('/captcha', captchaLimiter, (_req, res) => ok(res, captcha.create()));

  // Optional: no page leads here, and both answer 503 VERIFICATION_UNAVAILABLE unless SMTP is configured.
  /** POST /api/auth/verify-email { email, code } → 200 { message, nextStep: 'LOGIN', email } · 400 INVALID_CODE / EMAIL_ALREADY_VERIFIED */
  router.post('/verify-email', verifyIpLimiter, csrf, validate(verifyEmailSchema, 'body'), verifyEmailLimiter, asyncHandler(async (req, res) => {
    ok(res, await service.verifyEmail(req.valid.body));
  }));

  /** POST /api/auth/resend-verification { email, captchaId, captchaAnswer } → 200 with the same message whatever the email. */
  router.post('/resend-verification', resendIpLimiter, csrf, validate(resendVerificationSchema, 'body'), resendEmailLimiter, requireCaptcha,
    asyncHandler(async (req, res) => { ok(res, await service.resendVerification(req.valid.body)); }));

  router.post('/login', loginIpLimiter, csrf, validate(loginSchema, 'body'), loginEmailLimiter, requireCaptcha, asyncHandler(async (req, res) => {
    const { refresh, ...data } = await sessions.login(req.valid.body, { userAgent: ua(req) });
    res.cookie(REFRESH_COOKIE, refresh.token, refreshCookieOptions(refresh.maxAgeMs));
    ok(res, data);
  }));

  router.post('/refresh', refreshLimiter, csrf, asyncHandler(async (req, res) => {
    try {
      const { refresh, ...data } = await sessions.refresh(req.cookies?.[REFRESH_COOKIE], { userAgent: ua(req) });
      res.cookie(REFRESH_COOKIE, refresh.token, refreshCookieOptions(refresh.maxAgeMs));
      ok(res, data);
    } catch (e) {
      if (e.status === 401 && e.code !== 'REFRESH_RACE') res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
      throw e;
    }
  }));

  router.post('/logout', csrf, asyncHandler(async (req, res) => {
    await sessions.logout(req.cookies?.[REFRESH_COOKIE]).catch(() => {});
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
    noContent(res);
  }));

  router.post('/forgot-password', changes, forgotLimiter, csrf, validate(emailOnlySchema, 'body'), asyncHandler(async (req, res) => {
    ok(res, await sessions.forgotPassword(req.valid.body.email));
  }));

  router.post('/reset-password/validate', changes, forgotLimiter, csrf, validate(tokenSchema, 'body'), asyncHandler(async (req, res) => {
    ok(res, await sessions.validateResetToken(req.valid.body.token));
  }));

  router.post('/reset-password', changes, forgotLimiter, csrf, validate(resetPasswordSchema, 'body'), asyncHandler(async (req, res) => {
    const data = await sessions.resetPassword(req.valid.body.token, req.valid.body.password);
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
    ok(res, data);
  }));

  return router;
}

export default createAuthRouter;
