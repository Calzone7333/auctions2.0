// Settings for the authentication module only. Kept separate from config/env.js (public auction API).
// Every switch that allows writes to the shared database defaults to OFF and must be set by a person.
import { readDbTransport } from '../config/dbTransport.js';
import { developmentOnProduction, readPaymentMode } from '../payments/paymentMode.js';

const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const int = (v, fallback) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));
const str = (v) => String(v ?? '').trim();
const LEGACY_TZ_RE = /^(SYSTEM|[+-](0\d|1[0-4]):[0-5]\d)$/;

/**
 * Lock-out, identical to the other application's AuthController (verified 28 Dec 2026): the 5th wrong password sets
 * users.lock_time; the account is refused for 15 minutes from then; a correct password resets failed_attempt.
 */
export const LOCKOUT = Object.freeze({ maxAttempts: 5, minutes: 15 });
/** Captcha, identical to the other application's CaptchaService: 6 characters, 5 minutes, one use, case-insensitive. */
export const CAPTCHA = Object.freeze({ length: 6, ttlMs: 5 * 60_000, charset: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789' });

/** Read at call time (not import time) so tests and restarts see current values. */
export function readAuthConfig(e = process.env) {
  const isProd = e.NODE_ENV === 'production';
  const paymentMode = readPaymentMode(e);
  return {
    isProd,
    /** Owner approval that AuctionHub may create accounts in the `users` table shared with the other app. */
    sharedAccountsApproved: bool(e.AUTH_SHARED_ACCOUNTS_APPROVED),
    /** Restricted MySQL account for auth writes. Never falls back to DB_USER. */
    db: {
      host: str(e.DB_HOST),
      port: int(e.DB_PORT, 3306),
      database: str(e.DB_NAME),
      user: str(e.AUTH_DB_USER),
      password: e.AUTH_DB_PASSWORD ?? '',
      connectionLimit: int(e.AUTH_DB_CONNECTION_LIMIT, 5),
      /** TLS CA or pinned server key (AUTH_DB_SSL_CA / AUTH_DB_SERVER_PUBLIC_KEY, or the shared DB_*): config/dbTransport.js */
      transport: readDbTransport(e, 'AUTH_DB'),
    },
    /** Accounts that must never be used for application writes, whatever else is configured. */
    forbiddenDbUsers: ['hado', 'root', ...str(e.AUTH_FORBIDDEN_DB_USERS).split(',').map(str).filter(Boolean)],
    email: {
      provider: str(e.EMAIL_PROVIDER).toLowerCase() || 'none', // none | ses. Used only by password reset.
      from: str(e.EMAIL_FROM),
      sesRegion: str(e.AWS_SES_REGION),
    },
    /**
     * SMTP for OPTIONAL verification codes (same delivery method as the other application: Spring JavaMail
     * over SMTP with STARTTLS). Registration and login never need it.
     */
    smtp: {
      host: str(e.SMTP_HOST),
      port: int(e.SMTP_PORT, 587),
      /** true = TLS from the first byte (port 465); false = STARTTLS, which is then required. */
      secure: bool(e.SMTP_SECURE),
      user: str(e.SMTP_USER),
      password: e.SMTP_PASSWORD ?? '',
      from: str(e.SMTP_FROM),
    },
    /**
     * Time zone of the other application's own timestamps (lock_time, created_at): it writes Java LocalDateTime.now(),
     * i.e. its server's local time. 'SYSTEM' = MySQL NOW(), otherwise a fixed offset such as +05:30 or +00:00.
     * Unset or invalid: sign-in and registration stay off (prerequisite LEGACY_TIME_ZONE_NOT_SET).
     */
    legacyTimeZone: LEGACY_TZ_RE.test(str(e.AUTH_LEGACY_TIME_ZONE)) ? str(e.AUTH_LEGACY_TIME_ZONE) : 'SYSTEM',
    /** Must be set on purpose (not defaulted) before sign-in or registration writes those columns. */
    legacyTimeZoneSet: LEGACY_TZ_RE.test(str(e.AUTH_LEGACY_TIME_ZONE)),
    /** A development process may never sign in or register accounts on the production database. */
    developmentOnProduction: developmentOnProduction(e),
    /** Which orders give this account Premium: live always; test only for a tester while the site is in test mode. */
    paidModesFor: paymentMode.paidModesFor,
    /** Premium given by the other application counts only for accounts a person has verified (PREMIUM_VERIFIED_USER_IDS). */
    otherPremiumVerified: paymentMode.otherPremiumVerified,
    /** New accounts: closed in production until REGISTRATION_ENABLED=true; the listed emails may register anyway. */
    registration: {
      open: isProd ? str(e.REGISTRATION_ENABLED) === 'true' : str(e.REGISTRATION_ENABLED) !== 'false',
      allowedEmails: new Set(str(e.REGISTRATION_ALLOWED_EMAILS).toLowerCase().split(',').map(str).filter(Boolean)),
    },
    appBaseUrl: (str(e.APP_BASE_URL) || 'http://localhost:5173').replace(/\/+$/, ''),
    corsOrigins: str(e.CORS_ORIGIN || 'http://localhost:5173').split(',').map(str).filter(Boolean),
    bcryptCost: Math.min(Math.max(int(e.BCRYPT_COST, 12), 10), 14),
    registerRateLimit: { windowMs: 60 * 60 * 1000, limit: int(e.AUTH_REGISTER_RATE_LIMIT, isProd ? 5 : 30) },

    /** Sessions (auth-architecture.md §4). The secret lives only in backend/.env. */
    jwt: {
      secret: str(e.JWT_ACCESS_SECRET),
      issuer: 'auctionhub-api',
      audience: 'auctionhub-web',
      accessTtlSec: int(e.ACCESS_TOKEN_TTL_SECONDS, 600),
    },
    refreshTtlDays: int(e.REFRESH_TOKEN_TTL_DAYS, 7),
    rememberMeTtlDays: int(e.REMEMBER_ME_TTL_DAYS, 30),
    sessionMaxDays: int(e.SESSION_MAX_DAYS, 30),
    verifyRateLimit: { windowMs: 15 * 60 * 1000, perIp: int(e.AUTH_VERIFY_RATE_LIMIT_IP, isProd ? 20 : 100), perEmail: int(e.AUTH_VERIFY_RATE_LIMIT_EMAIL, isProd ? 5 : 30) },
    resetTokenTtlMin: int(e.PASSWORD_RESET_TTL_MINUTES, 30),
    loginRateLimit: { windowMs: 15 * 60 * 1000, perIp: int(e.AUTH_LOGIN_RATE_LIMIT_IP, isProd ? 10 : 50), perEmail: int(e.AUTH_LOGIN_RATE_LIMIT_EMAIL, isProd ? 5 : 20) },
  };
}

/** Tables created by migrations/001_auctionhub_auth.up.sql. Registration and sign-in need both. */
export const REQUIRED_AUTH_TABLES = ['auctionhub_users', 'auctionhub_refresh_tokens', 'auctionhub_registrations'];

/** "Resend code": at most one verification email per account per this many seconds. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** Extra table for password reset: migrations/003_auctionhub_password_resets.up.sql (not part of activation). */
export const PASSWORD_RESET_TABLES = ['auctionhub_password_resets'];
