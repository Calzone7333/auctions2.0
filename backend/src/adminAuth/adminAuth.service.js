import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../auth/password.service.js';

/** A real bcrypt hash (cost 12) of a random string: unknown emails cost the same time as known ones. */
const DUMMY_HASH = '$2a$12$yhT6BMwohXIGK1mzNn4KoO05vikGwF31qPjYwQrd9J0WdmmqVugR2';
const INVALID = () => ApiError.unauthorized('Incorrect email or password.', 'ADMIN_INVALID_CREDENTIALS');

/** What the browser may see about an admin. No hash, no lockout counters, no session version. */
export const publicAdmin = (a) => ({ id: a.id, email: a.email, fullName: a.fullName, role: a.role });

/**
 * Admin sign-in and sessions (docs/admin-auth.md).
 * Sessions are signed tokens in an HttpOnly cookie, checked against auctionhub_admins on EVERY request:
 * status ACTIVE, not locked, and the token's session_version equal to the row's. Bumping session_version
 * (sign-out, password change, lock-out, disable) ends every session at once, with no sessions table.
 */
const AUDIT_TABLE = 'auctionhub_admins';
const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

/**
 * @param deps.audit (entry) => void: admin.audit.js. Sign-in events are audited here, so every caller gets them.
 *   An audit failure never changes the answer the admin gets.
 */
export function createAdminAuthService({ cfg, repo, checkPrerequisites, now = () => Date.now(), audit = () => {} }) {
  const record = async (action, admin, extra = {}) => {
    try {
      await audit({ at: stamp(now()), adminId: admin?.id ?? null, role: admin?.role ?? null, action, table: AUDIT_TABLE, key: admin ? String(admin.id) : null, fields: [], ...extra });
    } catch (e) { console.error(`[admin-audit] could not record ${action}: ${e.message}`); }
  };
  const refuse = async (admin, error) => { await record('admin.login.failed', admin, { outcome: admin ? error.code : 'UNKNOWN_ACCOUNT' }); return error; };
  const key = new TextEncoder().encode(cfg.jwt.secret);
  const { issuer, audience, idleTtlSec, absoluteTtlSec } = cfg.jwt;
  // The dummy must use the configured cost, or unknown emails would answer faster than real ones.
  let dummyHash = cfg.bcryptCost === 12 ? Promise.resolve(DUMMY_HASH) : null;
  const dummy = () => (dummyHash ??= hashPassword(randomUUID(), cfg.bcryptCost));

  async function ready() {
    const missing = await checkPrerequisites();
    if (missing.length) {
      throw ApiError.unavailable(
        cfg.isProd ? "Admin sign-in isn't available yet." : `Admin sign-in isn't available yet. Waiting for: ${missing.map((m) => m.message).join('; ')}.`,
        'ADMIN_AUTH_UNAVAILABLE',
        cfg.isProd ? undefined : missing.map((m) => ({ field: 'prerequisite', code: m.code, issue: m.message })),
      );
    }
  }

  const assertUsable = (admin) => {
    if (admin.status !== 'ACTIVE') throw ApiError.forbidden('This admin account is disabled.', 'ADMIN_DISABLED');
    if (admin.locked) throw new ApiError(423, 'Too many failed attempts. Try again later.', undefined, 'ADMIN_LOCKED');
  };

  /** Token: sub, sv (session_version), at (sign-in time). exp = min(now + idle, at + absolute). */
  async function issue(admin, authTimeSec) {
    const nowSec = Math.floor(now() / 1000);
    const exp = Math.min(nowSec + idleTtlSec, authTimeSec + absoluteTtlSec);
    const token = await new SignJWT({ sv: admin.sessionVersion, at: authTimeSec, typ: 'admin' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(admin.id)).setIssuer(issuer).setAudience(audience)
      .setIssuedAt(nowSec).setExpirationTime(exp).setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: new Date(exp * 1000).toISOString(), absoluteExpiresAt: new Date((authTimeSec + absoluteTtlSec) * 1000).toISOString(), maxAgeMs: (exp - nowSec) * 1000 };
  }

  return {
    ready,

    /** POST /login (email + password). Every wrong email or password gets the same 401; failures count towards the lock. */
    async login({ email, password }) {
      await ready();
      const admin = await repo.findByEmail(email);
      if (!admin) { await verifyPassword(password, await dummy()); throw await refuse(null, INVALID()); }
      // Locked: refuse without checking the password, so a lock can't be used to test guesses.
      if (admin.locked) throw await refuse(admin, new ApiError(423, 'Too many failed attempts. Try again later.', undefined, 'ADMIN_LOCKED'));
      if (!(await verifyPassword(password, admin.passwordHash))) { await repo.recordFailure(admin.id, cfg.lockout); throw await refuse(admin, INVALID()); }
      if (admin.status !== 'ACTIVE') throw await refuse(admin, ApiError.forbidden('This admin account is disabled.', 'ADMIN_DISABLED'));
      await repo.recordSuccess(admin.id);
      const session = await issue(admin, Math.floor(now() / 1000));
      await record('admin.login', admin);
      return { admin: publicAdmin(admin), mustChangePassword: admin.mustChangePassword, ...session };
    },

    /**
     * Verifies a session cookie and reloads the admin. Returns { admin, mustChangePassword, renewed? }.
     * `renewed` (a fresh token) is returned once more than half of the idle time has passed.
     */
    async authenticate(token) {
      await ready();
      let payload;
      try {
        ({ payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['HS256'], currentDate: new Date(now()) }));
      } catch (e) {
        if (e instanceof joseErrors.JWTExpired) throw ApiError.unauthorized('Your admin session has ended. Sign in again.', 'ADMIN_SESSION_EXPIRED');
        throw ApiError.unauthorized('Please sign in to the admin panel.', 'ADMIN_SESSION_REQUIRED');
      }
      if (payload.typ !== 'admin' || !/^\d{1,18}$/.test(String(payload.sub)) || !Number.isInteger(payload.sv) || !Number.isInteger(payload.at)) {
        throw ApiError.unauthorized('Please sign in to the admin panel.', 'ADMIN_SESSION_REQUIRED');
      }
      const admin = await repo.findById(Number(payload.sub));
      if (!admin || admin.sessionVersion !== payload.sv) throw ApiError.unauthorized('Your admin session has ended. Sign in again.', 'ADMIN_SESSION_EXPIRED');
      assertUsable(admin);
      const nowSec = Math.floor(now() / 1000);
      const renew = payload.exp - nowSec < idleTtlSec / 2 && payload.at + absoluteTtlSec > nowSec;
      const session = { expiresAt: new Date(payload.exp * 1000).toISOString(), absoluteExpiresAt: new Date((payload.at + absoluteTtlSec) * 1000).toISOString() };
      return { admin, mustChangePassword: admin.mustChangePassword, session, renewed: renew ? await issue(admin, payload.at) : null };
    },

    /** Signs this admin out everywhere (there is no per-device session record by design). */
    async logout(admin) {
      await repo.bumpSessionVersion(admin.id);
      await record('admin.logout', admin);
    },

    /** Requires the current password. Ends all sessions, then issues a new one for this browser. */
    async changePassword(admin, { currentPassword, password }) {
      await ready();
      if (!(await verifyPassword(currentPassword, admin.passwordHash))) {
        await repo.recordFailure(admin.id, cfg.lockout);
        await record('admin.password.change.failed', admin, { outcome: 'WRONG_CURRENT_PASSWORD' });
        throw ApiError.badRequest('Your current password is incorrect.', [{ field: 'currentPassword', issue: 'Your current password is incorrect.' }]);
      }
      const hash = await hashPassword(password, cfg.bcryptCost);
      await repo.changePassword(admin.id, hash);
      const fresh = await repo.findById(admin.id);
      const session = await issue(fresh, Math.floor(now() / 1000));
      await record('admin.password.change', fresh, { fields: ['password'] });
      return { admin: publicAdmin(fresh), mustChangePassword: false, ...session };
    },
  };
}
