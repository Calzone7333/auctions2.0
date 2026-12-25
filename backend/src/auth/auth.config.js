// Settings for the authentication module only. Kept separate from config/env.js (public auction API).
// Every switch that allows writes to the shared database defaults to OFF and must be set by a person.
import { readDbTransport } from '../config/dbTransport.js';

const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const int = (v, fallback) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));
const str = (v) => String(v ?? '').trim();

/** Read at call time (not import time) so tests and restarts see current values. */
export function readAuthConfig(e = process.env) {
  const isProd = e.NODE_ENV === 'production';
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
    resetTokenTtlMin: int(e.PASSWORD_RESET_TTL_MINUTES, 30),
    loginRateLimit: { windowMs: 15 * 60 * 1000, perIp: int(e.AUTH_LOGIN_RATE_LIMIT_IP, isProd ? 10 : 50), perEmail: int(e.AUTH_LOGIN_RATE_LIMIT_EMAIL, isProd ? 5 : 20) },
  };
}

/** Table created by migrations/001_auctionhub_auth.up.sql. Registration and sign-in need it. */
export const REQUIRED_AUTH_TABLES = ['auctionhub_refresh_tokens'];

/** Extra table for password reset: migrations/003_auctionhub_password_resets.up.sql (not part of activation). */
export const PASSWORD_RESET_TABLES = ['auctionhub_password_resets'];
