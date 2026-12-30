import { randomUUID } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { LOCKOUT } from './auth.config.js';
import { hashPassword, verifyPassword } from './password.service.js';
import { newOpaqueToken, OPAQUE_TOKEN_RE, passwordFingerprint, sha256 } from './token.service.js';

/** 403, as the other application answers a locked account. */
const lockedError = (message) => ApiError.forbidden(message, 'ACCOUNT_LOCKED');
const toMysqlUtc = (d) => d.toISOString().slice(0, 23).replace('T', ' ');
/** Compared against when the email is unknown, so the response time doesn't reveal whether an account exists. */
let dummyHash;
const getDummyHash = (cost) => (dummyHash ??= hashPassword(newOpaqueToken().slice(0, 20), cost));
const REFRESH_RACE_GRACE_SECONDS = 10;
const RESET_SENT_MESSAGE = "If an account exists for that email, we've sent a link to reset the password. It expires soon, so use it promptly.";

/** The only user fields ever sent to the browser. */
export const publicUser = (u) => ({
  id: u.id,
  fullName: u.fullName ?? null,
  email: u.email,
  phone: u.phone ?? null,
  role: u.role,
  accountType: u.accountType,
  planExpiry: u.planExpiry ?? null,
  emailVerified: Boolean(u.emailVerified),
  memberSince: u.createdAt ?? null,
});

function unavailable(missing, cfg, code, intro) {
  const list = missing.map((m) => (cfg.isProd ? m.message.replace(/ \(.*\)$/, '') : m.message));
  return ApiError.unavailable(
    `${intro} It is waiting for: ${list.join('; ')}.`,
    code,
    missing.map((m, i) => ({ field: 'prerequisite', code: m.code, issue: list[i] })),
  );
}

/**
 * Sign-in, sessions and account self-service (auth-architecture.md §3–§4).
 * Every operation first checks the session prerequisites; until they pass, it answers 503 AUTH_UNAVAILABLE
 * and touches no table.
 *
 * @param deps.cfg                       readAuthConfig()
 * @param deps.repo                      createSessionRepository() or an in-memory stand-in
 * @param deps.tokens                    createTokenService(cfg), or a function returning one (built lazily)
 * @param deps.checkPrerequisites        () => Promise<missing[]> for sessions
 * @param deps.checkResetPrerequisites   () => Promise<missing[]> for password reset by email
 * @param deps.mailer                    { sendPasswordResetEmail({ to, fullName, link }) }
 */
export function createSessionService({ cfg, repo, tokens, checkPrerequisites, checkResetPrerequisites, mailer }) {
  const getTokens = typeof tokens === 'function' ? tokens : () => tokens;

  async function ready() {
    const missing = await checkPrerequisites();
    if (missing.length) throw unavailable(missing, cfg, 'AUTH_UNAVAILABLE', "Sign-in isn't enabled yet.");
  }

  /**
   * For an existing sign-in (refresh, every authenticated request): only `blocked` ends it. A lock-out stops new
   * sign-ins but, as in the other application, does not sign out sessions already open; otherwise anyone could sign
   * a member out by typing wrong passwords for their email.
   */
  function assertUsable(user) {
    if (user.blocked) throw ApiError.forbidden('This account has been disabled. Please contact support.', 'ACCOUNT_DISABLED');
  }

  async function issueSession(user, { rememberMe, userAgent, familyId = randomUUID(), familyExpiresAt, rotateFromId }) {
    const raw = newOpaqueToken();
    const ttlDays = rememberMe ? cfg.rememberMeTtlDays : cfg.refreshTtlDays;
    const familyEnd = familyExpiresAt ?? toMysqlUtc(new Date(Date.now() + cfg.sessionMaxDays * 86_400_000));
    const row = {
      userId: user.id, familyId, tokenHash: sha256(raw), rememberMe, ttlDays, familyExpiresAt: familyEnd,
      userAgent: userAgent?.slice(0, 255) ?? null, passwordFp: passwordFingerprint(user.passwordHash),
    };
    if (rotateFromId) {
      const rotated = await repo.rotateRefreshToken(rotateFromId, row);
      if (!rotated) throw ApiError.unauthorized('Your session was refreshed in another tab. Please try again.', 'REFRESH_RACE');
    } else {
      await repo.insertRefreshToken(row);
    }
    const t = getTokens();
    return {
      accessToken: await t.signAccess(user),
      expiresIn: t.accessTtlSec,
      user: publicUser(user),
      refresh: { token: raw, maxAgeMs: rememberMe ? ttlDays * 86_400_000 : null },
    };
  }

  return {
    /**
     * Email + password, in the other application's order (AuthController.authenticateUser, verified 28 Dec 2026).
     * The captcha is checked by the route before this runs.
     *   1. lock recorded and still running (lock_time + 15 min in the future) → 403 ACCOUNT_LOCKED, password not checked;
     *      lock recorded but run out → failed_attempt 0 and lock_time NULL, then continue
     *   2. password wrong → failed_attempt + 1; the 5th sets lock_time → 403 ACCOUNT_LOCKED, otherwise 401 with
     *      "Attempt n of 5"; unknown email → the same 401 without a count
     *   3. password right → blocked → 403 ACCOUNT_DISABLED; otherwise failed_attempt/lock_time cleared and a session issued
     * Whether the email is verified is never checked, as in the other application (owner's decision 29 Dec 2026).
     */
    async login({ email, password, rememberMe = false }, { userAgent } = {}) {
      await ready();
      const user = await repo.findUserByEmail(email);
      if (user?.locked) throw lockedError(`This account is locked after ${LOCKOUT.maxAttempts} incorrect passwords. Please try again after ${LOCKOUT.minutes} minutes.`);
      if (user?.lockTimeSet) { await repo.clearFailedLogins(user.id); user.failedAttempt = 0; user.lockTimeSet = false; }

      const ok = await verifyPassword(password, user?.passwordHash ?? await getDummyHash(cfg.bcryptCost));
      if (!user) throw ApiError.unauthorized('Incorrect email or password.', 'INVALID_CREDENTIALS');
      if (!ok) {
        const counted = await repo.recordFailedLogin(user.id);
        if (counted?.locked) throw lockedError(`This account is now locked after ${LOCKOUT.maxAttempts} incorrect passwords. Please try again in ${LOCKOUT.minutes} minutes.`);
        throw new ApiError(
          401,
          counted ? `Incorrect email or password. Attempt ${counted.attempts} of ${LOCKOUT.maxAttempts}.` : 'Incorrect email or password.',
          counted ? [{ field: 'attempts', issue: `${counted.attempts}/${LOCKOUT.maxAttempts}` }] : undefined,
          'INVALID_CREDENTIALS',
        );
      }
      if (user.blocked) throw ApiError.forbidden('This account has been disabled. Please contact support.', 'ACCOUNT_DISABLED');
      if (user.failedAttempt > 0) await repo.clearFailedLogins(user.id);
      return issueSession(user, { rememberMe, userAgent });
    },

    async refresh(rawToken, { userAgent } = {}) {
      if (!rawToken || !OPAQUE_TOKEN_RE.test(rawToken)) throw ApiError.unauthorized('Please sign in.', 'NO_SESSION');
      await ready();
      const row = await repo.findRefreshToken(sha256(rawToken));
      if (!row) throw ApiError.unauthorized('Please sign in.', 'NO_SESSION');
      if (row.revoked) throw ApiError.unauthorized('Your session has ended. Please sign in again.', 'SESSION_REVOKED');
      if (row.used) {
        // Two tabs refreshing at once: the loser retries with the new cookie. Anything later is token reuse.
        if (row.usedSecondsAgo != null && row.usedSecondsAgo <= REFRESH_RACE_GRACE_SECONDS) {
          throw ApiError.unauthorized('Your session was refreshed in another tab. Please try again.', 'REFRESH_RACE');
        }
        await repo.revokeFamily(row.familyId, 'reuse_detected');
        throw ApiError.unauthorized('For your security you have been signed out. Please sign in again.', 'SESSION_REVOKED');
      }
      if (row.expired || row.familyExpired) throw ApiError.unauthorized('Your session has expired. Please sign in again.', 'SESSION_EXPIRED');
      const user = await repo.findUserById(row.userId);
      if (!user || user.blocked) {
        await repo.revokeFamily(row.familyId, 'account_unavailable');
        if (!user) throw ApiError.unauthorized('Please sign in.', 'NO_SESSION');
        assertUsable(user);
      }
      // Password changed since this sign-in, here or in the other application → the whole sign-in ends.
      if (row.passwordFp !== passwordFingerprint(user.passwordHash)) {
        await repo.revokeFamily(row.familyId, 'password_changed');
        throw ApiError.unauthorized('Your password was changed. Please sign in again.', 'SESSION_REVOKED');
      }
      return issueSession(user, { rememberMe: row.rememberMe, userAgent, familyId: row.familyId, familyExpiresAt: row.familyExpiresAt, rotateFromId: row.id });
    },

    /** Always succeeds from the caller's view; revokes the sign-in if the token is known. */
    async logout(rawToken) {
      if (!rawToken || !OPAQUE_TOKEN_RE.test(rawToken)) return;
      if ((await checkPrerequisites()).length) return;
      const row = await repo.findRefreshToken(sha256(rawToken));
      if (row && !row.revoked) await repo.revokeFamily(row.familyId, 'logout');
    },

    async logoutAll(user) {
      await repo.revokeAllForUser(user.id, 'logout_all');
    },

    /** Verifies an access token and reloads the user, so blocking or a password change applies at once. */
    async authenticate(accessToken) {
      await ready();
      const payload = await getTokens().verifyAccess(accessToken);
      const user = await repo.findUserById(Number(payload.sub));
      if (!user) throw ApiError.unauthorized('Please sign in to continue.', 'TOKEN_INVALID');
      assertUsable(user);
      if (payload.pv !== passwordFingerprint(user.passwordHash)) {
        throw ApiError.unauthorized('Your password was changed. Please sign in again.', 'TOKEN_INVALID');
      }
      return user;
    },

    async forgotPassword(email) {
      const missing = await checkResetPrerequisites();
      if (missing.length) throw unavailable(missing, cfg, 'PASSWORD_RESET_UNAVAILABLE', "Password reset by email isn't available yet.");
      const user = await repo.findUserByEmail(email);
      if (user && !user.blocked) {
        const raw = newOpaqueToken();
        const link = `${cfg.appBaseUrl}/reset-password?token=${raw}`;
        try {
          await repo.createPasswordReset(user.id, sha256(raw), cfg.resetTokenTtlMin, () => mailer.sendPasswordResetEmail({ to: user.email, fullName: user.fullName, link }));
        } catch {
          throw ApiError.unavailable("We couldn't send the reset email. Please try again later.", 'EMAIL_SEND_FAILED');
        }
      }
      return { message: RESET_SENT_MESSAGE };
    },

    async validateResetToken(token) {
      await ready();
      return { valid: await repo.isResetTokenValid(sha256(token)) };
    },

    async resetPassword(token, password) {
      await ready();
      const hash = await hashPassword(password, cfg.bcryptCost);
      const userId = await repo.applyPasswordReset(sha256(token), hash);
      if (!userId) throw ApiError.badRequest('This reset link is invalid, has expired or was already used. Request a new one.', [{ field: 'token', issue: 'invalid or expired' }]);
      return { message: 'Your password has been changed and every device has been signed out. Sign in with the new password.' };
    },

    async changePassword(user, currentPassword, newPassword) {
      if (!(await verifyPassword(currentPassword, user.passwordHash))) {
        throw ApiError.badRequest('Your current password is incorrect.', [{ field: 'currentPassword', issue: 'Your current password is incorrect.' }]);
      }
      await repo.changePassword(user.id, await hashPassword(newPassword, cfg.bcryptCost));
      return { message: 'Password changed. Every device has been signed out; please sign in again.' };
    },

    /** phone undefined → the stored number is kept (not checked, not written). */
    async updateProfile(user, { fullName, phone }) {
      if (phone !== undefined && await repo.phoneUsedByOther(user.id, phone)) {
        throw ApiError.conflict('This mobile number is already linked to another account.', 'PHONE_IN_USE');
      }
      await repo.updateProfile(user.id, phone === undefined ? { fullName } : { fullName, phone });
      return publicUser(await repo.findUserById(user.id));
    },
  };
}
