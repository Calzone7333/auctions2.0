import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from './password.service.js';

const DUPLICATE_MESSAGE = 'An account with this email may already exist. Try logging in instead.';

/**
 * Email-free registration (decision 25 Dec 2026: no OTP, no verification email):
 *   1. prerequisites (approval, restricted DB user, migration, JWT secret), else 503 and NOTHING is read or written
 *   2. read-only duplicate check on email → 409
 *   3. bcrypt hash ($2a$, compatible with the other application's Spring accounts)
 *   4. one INSERT into users; is_email_verified stays 0 because email ownership was not proven
 * The user then logs in normally; no session is created here.
 *
 * @param deps.checkPrerequisites () => Promise<Array<{code,message}>>
 * @param deps.accounts           { emailExists, createAccount }
 * @param deps.cfg                readAuthConfig() result
 */
export function createRegistrationService({ checkPrerequisites, accounts, cfg }) {
  return {
    async register({ fullName, email, password }) {
      const missing = await checkPrerequisites();
      if (missing.length) {
        const list = missing.map((m) => (cfg.isProd ? m.message.replace(/ \(.*\)$/, '') : m.message));
        throw ApiError.unavailable(
          `Registration isn't enabled yet. It is waiting for: ${list.join('; ')}.`,
          'REGISTRATION_UNAVAILABLE',
          missing.map((m, i) => ({ field: 'prerequisite', code: m.code, issue: list[i] })),
        );
      }

      if (await accounts.emailExists(email)) throw ApiError.conflict(DUPLICATE_MESSAGE, 'ACCOUNT_EXISTS');

      const passwordHash = await hashPassword(password, cfg.bcryptCost);
      try {
        await accounts.createAccount({ fullName, email, passwordHash });
      } catch (e) {
        // Two sign-ups with the same email at once: the unique index on users.email catches the second.
        if (e.code === 'ER_DUP_ENTRY') throw ApiError.conflict(DUPLICATE_MESSAGE, 'ACCOUNT_EXISTS');
        throw e;
      }

      return { message: 'Account created. You can now log in.', nextStep: 'LOGIN', email };
    },
  };
}
