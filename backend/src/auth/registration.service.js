import { randomInt, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from './password.service.js';
import { RESEND_COOLDOWN_SECONDS } from './auth.config.js';

const DUPLICATE_MESSAGE = 'An account with this email may already exist. Try logging in instead.';
const INVALID_CODE_MESSAGE = 'This verification code is not valid. Check the code in the email and try again.';

/** 6 digits, as the other application: String.format("%06d", random.nextInt(1000000)). */
export const newVerificationCode = () => String(randomInt(1_000_000)).padStart(6, '0');

const sameCode = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Registration, matching the other application's AuthController (verified 28 Dec 2026) except that no email is sent:
 *   register: (captcha, checked by the route) → open, or the email is on the invited list → else 403 → duplicate email → 409 → bcrypt $2a$ → one INSERT with
 *             is_verified 1 and is_email_verified 0. The member can log in straight away.
 * Email verification is OPTIONAL (owner's decision 29 Dec 2026): it never blocks registration or login, and neither
 * depends on SMTP. The two endpoints below only work where SMTP has been set up; no page leads to them:
 *   resend:   email → a 6-digit code is stored and emailed (Auctions2.0 registrations only, one a minute)
 *   verify:   email + code → is_email_verified 1, code cleared
 * No session is created by any of them. Until its prerequisites pass, each answers 503 and NOTHING is read or written.
 *
 * @param deps.checkPrerequisites             () => Promise<Array<{code,message}>> for registration
 * @param deps.checkVerificationPrerequisites the same for verify/resend (registration's plus SMTP)
 * @param deps.accounts           { emailExists, createAccount, findVerification, markEmailVerified,
 *                                  findPendingRegistration, replaceVerificationCode }
 * @param deps.mailer             { sendVerificationEmail({ to, fullName, code }) }
 * @param deps.cfg                readAuthConfig() result
 * @param deps.log                where a failed email is reported (never the code)
 */
export function createRegistrationService({ checkPrerequisites, checkVerificationPrerequisites, accounts, mailer, cfg, log = console }) {
  async function ready(check, code, intro) {
    const missing = await check();
    if (missing.length) {
      const list = missing.map((m) => (cfg.isProd ? m.message.replace(/ \(.*\)$/, '') : m.message));
      throw ApiError.unavailable(
        `${intro} It is waiting for: ${list.join('; ')}.`,
        code,
        missing.map((m, i) => ({ field: 'prerequisite', code: m.code, issue: list[i] })),
      );
    }
  }
  const registrationReady = () => ready(checkPrerequisites, 'REGISTRATION_UNAVAILABLE', "Registration isn't enabled yet.");
  const verificationReady = () => ready(checkVerificationPrerequisites, 'VERIFICATION_UNAVAILABLE', "Email verification isn't available. You don't need it to log in.");

  return {
    async register({ fullName, email, password }) {
      await registrationReady();
      const { open, allowedEmails } = cfg.registration ?? { open: true };
      if (!open && !allowedEmails.has(email.toLowerCase())) {
        throw ApiError.forbidden("New accounts aren't open yet. Please try again later.", 'REGISTRATION_CLOSED');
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

    async verifyEmail({ email, code }) {
      await verificationReady();
      const account = await accounts.findVerification(email);
      if (account?.emailVerified) throw new ApiError(400, 'This email address is already verified. You can log in.', undefined, 'EMAIL_ALREADY_VERIFIED');
      if (!account || !sameCode(account.code, code) || !(await accounts.markEmailVerified(account.id, code))) {
        throw new ApiError(400, INVALID_CODE_MESSAGE, [{ field: 'code', issue: INVALID_CODE_MESSAGE }], 'INVALID_CODE');
      }
      return { message: 'Email verified. You can now log in.', nextStep: 'LOGIN', email };
    },

    /**
     * Emails a code. The answer is the same whether or not the email exists, is verified, was registered elsewhere,
     * or is cooling down, so it can't be used to find out who has an account. Only an Auctions2.0 registration that is
     * still unverified, with no code sent in the last minute, gets an email. Captcha and rate limits are on the route.
     */
    async resendVerification({ email }) {
      await verificationReady();
      const generic = { message: 'If this email has an account waiting for verification, we have sent a new 6-digit code. It can take a few minutes to arrive.', email };
      const pending = await accounts.findPendingRegistration(email, RESEND_COOLDOWN_SECONDS);
      if (!pending || pending.coolingDown) return generic;
      const code = newVerificationCode();
      if (!(await accounts.replaceVerificationCode(pending.id, code))) return generic;
      try {
        await mailer.sendVerificationEmail({ to: email, fullName: pending.fullName, code });
      } catch (e) {
        log.error?.(`[auth] verification email could not be sent: ${e?.code ?? e?.name ?? 'error'}`);
      }
      return generic;
    },
  };
}
