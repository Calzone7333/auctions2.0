// Settings for the independent Admin Panel sign-in (docs/admin-auth.md). Separate from the public site's
// auth (src/auth) on purpose: different table, different MySQL account, different signing secret, different cookie.
// Every switch defaults to OFF.

const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const int = (v, fallback) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));
const str = (v) => String(v ?? '').trim();

import { readDbTransport } from '../config/dbTransport.js';

export const ADMIN_TABLE = 'auctionhub_admins';
/** Columns the migration must have created; checked read-only before sign-in is allowed. */
export const REQUIRED_ADMIN_COLUMNS = [
  'id', 'email', 'full_name', 'password_hash', 'role', 'status', 'must_change_password', 'failed_login_count',
  'locked_until', 'session_version', 'password_changed_at', 'last_login_at',
];
export const ADMIN_COOKIE = 'ah_admin';
export const ADMIN_ROLES = ['VIEWER', 'ADMIN', 'SUPER_ADMIN'];

/** Read at call time so tests and restarts see current values. */
export function readAdminAuthConfig(e = process.env) {
  const isProd = e.NODE_ENV === 'production';
  const setupKey = str(e.ADMIN_SETUP_KEY);
  return {
    isProd,
    /** Owner approval that the new admin sign-in may be used at all. */
    approved: bool(e.ADMIN_AUTH_APPROVED),
    /** Restricted MySQL account that may only SELECT/INSERT/UPDATE auctionhub_admins. Never DB_USER or AUTH_DB_USER. */
    db: {
      host: str(e.DB_HOST),
      port: int(e.DB_PORT, 3306),
      database: str(e.DB_NAME),
      user: str(e.ADMIN_DB_USER),
      password: e.ADMIN_DB_PASSWORD ?? '',
      connectionLimit: int(e.ADMIN_DB_CONNECTION_LIMIT, 3),
      /** TLS CA or pinned server key (ADMIN_DB_SSL_CA / ADMIN_DB_SERVER_PUBLIC_KEY, or the shared DB_*): config/dbTransport.js */
      transport: readDbTransport(e, 'ADMIN_DB'),
    },
    // The admin account must be its own: not the privileged accounts, not the read account, not the public auth account.
    forbiddenDbUsers: ['hado', 'root', str(e.DB_USER), str(e.AUTH_DB_USER), ...str(e.AUTH_FORBIDDEN_DB_USERS).split(',')]
      .map((u) => str(u).toLowerCase()).filter(Boolean),
    jwt: {
      secret: str(e.ADMIN_JWT_SECRET),
      publicSecret: str(e.JWT_ACCESS_SECRET), // only to make sure the two are different
      issuer: 'auctionhub-api',
      audience: 'auctionhub-admin',
      idleTtlSec: int(e.ADMIN_SESSION_IDLE_MINUTES, 30) * 60,      // sliding: renewed while the admin is active
      absoluteTtlSec: int(e.ADMIN_SESSION_MAX_HOURS, 8) * 3600,    // hard cap since sign-in, then sign in again
    },
    /**
     * One-time setup link for the first SUPER_ADMIN (adminSetup.service.js). Unset (default) = setup is off.
     * Must be 32+ random bytes in base64url (43+ characters) and not one of the signing secrets.
     */
    setupKey,
    setupKeyReady: /^[A-Za-z0-9_-]{43,200}$/.test(setupKey) && ![str(e.ADMIN_JWT_SECRET), str(e.JWT_ACCESS_SECRET)].includes(setupKey),
    setupRateLimit: { windowMs: 15 * 60_000, check: isProd ? 30 : 200, create: isProd ? 10 : 100 },
    corsOrigins: str(e.CORS_ORIGIN || 'http://localhost:5173').split(',').map(str).filter(Boolean),
    bcryptCost: Math.min(Math.max(int(e.ADMIN_BCRYPT_COST, 12), 12), 14),
    lockout: { maxFailures: int(e.ADMIN_LOCKOUT_FAILURES, 5), minutes: int(e.ADMIN_LOCKOUT_MINUTES, 15) },
    loginRateLimit: { windowMs: 15 * 60_000, perIp: int(e.ADMIN_LOGIN_RATE_PER_IP, isProd ? 10 : 50), perEmail: int(e.ADMIN_LOGIN_RATE_PER_EMAIL, 5) },
  };
}
