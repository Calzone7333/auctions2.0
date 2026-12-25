/**
 * MySQL access for registration. Only used after every prerequisite has passed, through the
 * restricted AuctionHub account (authDb.js). All values go through `?` placeholders.
 *
 * Shared `users` table conventions (verified read-only on 24 and 25 Dec 2026):
 *  - email is unique (index) and stored lower-case; password_hash is Spring bcrypt `$2a$`.
 *  - NOT NULL without defaults: email, password_hash, blocked, copy_count → always set here.
 *  - created_at / updated_at have no defaults → set to UTC_TIMESTAMP(6).
 *  - phone_number is left NULL: registration no longer asks for a mobile number.
 */
/** Stored format for mobile numbers, plus the forms an existing row might use. Used by profile editing (PATCH /api/me/profile). */
export const phoneVariants = (tenDigits) => [`+91${tenDigits}`, tenDigits, `91${tenDigits}`, `0${tenDigits}`, `+91 ${tenDigits}`, `+91-${tenDigits}`];

export function createAccountRepository(getPool) {
  return {
    /** Read-only duplicate check. */
    async emailExists(email) {
      const [rows] = await getPool().query('SELECT 1 FROM users WHERE email = ? LIMIT 1', [email]);
      return rows.length > 0;
    },

    /**
     * One INSERT, no other table touched. New accounts: role USER, FREE, not blocked,
     * email NOT verified (ownership not proven), is_verified 0.
     */
    async createAccount({ fullName, email, passwordHash }) {
      const [res] = await getPool().query(
        `INSERT INTO users
           (email, password_hash, full_name, role, account_type,
            blocked, copy_count, is_email_verified, is_verified, failed_attempt, created_at, updated_at)
         VALUES (?, ?, ?, 'USER', 'FREE', 0, 0, 0, 0, 0, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))`,
        [email, passwordHash, fullName],
      );
      return Number(res.insertId);
    },
  };
}
