/**
 * MySQL access for registration. Only used after every prerequisite has passed, through the
 * restricted AuctionHub account (authDb.js). All values go through `?` placeholders.
 *
 * Shared `users` table conventions (verified read-only on 24 and 25 Dec 2026):
 *  - email is unique (index) and stored lower-case; password_hash is Spring bcrypt `$2a$`.
 *  - NOT NULL without defaults: email, password_hash, blocked, copy_count → always set here.
 *  - created_at / updated_at have no defaults → set in the other application's clock (legacyNow).
 *  - phone_number is left NULL: the other application's sign-up form doesn't send one either.
 */
import { legacyNow } from './legacyClock.js';

/** Stored format for mobile numbers, plus the forms an existing row might use. Used by profile editing (PATCH /api/me/profile). */
export const phoneVariants = (tenDigits) => [`+91${tenDigits}`, tenDigits, `91${tenDigits}`, `0${tenDigits}`, `+91 ${tenDigits}`, `+91-${tenDigits}`];

export function createAccountRepository(getPool, { legacyTimeZone = 'SYSTEM' } = {}) {
  const [now, nowParams] = legacyNow(legacyTimeZone);
  return {
    /** Read-only duplicate check. */
    async emailExists(email) {
      const [rows] = await getPool().query('SELECT 1 FROM auctionhub_users WHERE email = ? LIMIT 1', [email]);
      return rows.length > 0;
    },

    /**
     * One transaction, two INSERTs: the users row the other application's registerUser() writes (verified 28 Dec 2026:
     * role USER, account FREE, is_verified 1 ("regular users are verified by default"), is_email_verified 0, not blocked,
     * copy_count 0, failed_attempt 0, created_at/updated_at in that application's clock; email_verification_token stays
     * NULL because no code is sent), and AuctionHub's own auctionhub_registrations row that records that the account was
     * registered here. Both rows exist, or neither (rolled back). code_sent_at is NOT NULL, so it starts as the
     * registration time.
     */
    async createAccount({ fullName, email, passwordHash }) {
      const conn = await getPool().getConnection();
      try {
        await conn.beginTransaction();
        const [res] = await conn.query(
          `INSERT INTO auctionhub_users
             (email, password_hash, full_name, role, account_type, blocked, copy_count,
              is_email_verified, email_verification_token, is_verified, failed_attempt, created_at, updated_at)
           VALUES (?, ?, ?, 'USER', 'FREE', 0, 0, 0, NULL, 1, 0, ${now}, ${now})`,
          [email, passwordHash, fullName, ...nowParams, ...nowParams],
        );
        const id = Number(res.insertId);
        await conn.query(
          'INSERT INTO auctionhub_registrations (user_id, registered_at, code_sent_at) VALUES (?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))',
          [id],
        );
        await conn.commit();
        return id;
      } catch (e) {
        await conn.rollback().catch(() => {});
        throw e;
      } finally {
        conn.release();
      }
    },

    /**
     * For "resend code": the account only if Auctions2.0 registered it and its email is still unverified, else null.
     * → { id, fullName, coolingDown } where coolingDown = a code was sent less than `cooldownSeconds` ago. Read-only.
     */
    async findPendingRegistration(email, cooldownSeconds) {
      const [[r]] = await getPool().query(
        `SELECT u.id, u.full_name AS fullName,
                (r.code_sent_at > UTC_TIMESTAMP(6) - INTERVAL ? SECOND) AS coolingDown
           FROM auctionhub_users u JOIN auctionhub_registrations r ON r.user_id = u.id
          WHERE u.email = ? AND u.is_email_verified = 0 LIMIT 1`, [cooldownSeconds, email],
      );
      return r ? { id: Number(r.id), fullName: r.fullName, coolingDown: Number(r.coolingDown) === 1 } : null;
    },

    /**
     * A new code replaces the old one (the old one stops working) and the send time is recorded, in one transaction.
     * Only while still unverified. → true when the code was replaced.
     */
    async replaceVerificationCode(id, code) {
      const conn = await getPool().getConnection();
      try {
        await conn.beginTransaction();
        const [res] = await conn.query(
          `UPDATE auctionhub_users SET email_verification_token = ?, updated_at = ${now} WHERE id = ? AND is_email_verified = 0`,
          [code, ...nowParams, id],
        );
        if (res.affectedRows !== 1) { await conn.rollback(); return false; }
        await conn.query('UPDATE auctionhub_registrations SET code_sent_at = UTC_TIMESTAMP(6) WHERE user_id = ?', [id]);
        await conn.commit();
        return true;
      } catch (e) {
        await conn.rollback().catch(() => {});
        throw e;
      } finally {
        conn.release();
      }
    },

    /** → { id, fullName, emailVerified, code } or null. Read-only. */
    async findVerification(email) {
      const [[r]] = await getPool().query(
        `SELECT id, full_name AS fullName, CAST(is_email_verified AS UNSIGNED) AS ev, email_verification_token AS code
           FROM auctionhub_users WHERE email = ? LIMIT 1`, [email],
      );
      return r ? { id: Number(r.id), fullName: r.fullName, emailVerified: Number(r.ev) === 1, code: r.code ?? null } : null;
    },

    /**
     * The other application's verifySignupOtp(): is_email_verified 1, code cleared. Guarded on the code still being
     * the one checked, so two requests can't both succeed. → true when this call verified the address.
     */
    async markEmailVerified(id, code) {
      const [res] = await getPool().query(
        `UPDATE auctionhub_users SET is_email_verified = 1, email_verification_token = NULL, updated_at = ${now}
          WHERE id = ? AND email_verification_token = ?`,
        [...nowParams, id, code],
      );
      return res.affectedRows === 1;
    },
  };
}
