/**
 * MySQL access for sign-in, sessions, email/password links, profile and saved auctions.
 * Only used after the session prerequisites pass, through the restricted AuctionHub account (authDb.js),
 * whose column-level grants are listed in docs/dba-requirements.md §2.2. All values use `?` placeholders.
 * AuctionHub's own table (auctionhub_refresh_tokens) is stored and compared in UTC (UTC_TIMESTAMP(6)), matching
 * migration 001. Columns of the shared `users` table use the other application's clock (legacyClock.js).
 *
 * Written in `users` by sign-in: failed_attempt, lock_time, updated_at (the other application's lock-out, same rule).
 * Never written: role, blocked, account_type, email, reset_password_token, payments.
 */
import { phoneVariants } from './account.repository.js';
import { LOCKOUT } from './auth.config.js';
import { legacyNow } from './legacyClock.js';

/**
 * Columns read for sign-in. Lock-out uses the other application's columns (failed_attempt, lock_time), with its rule:
 * locked while lock_time + 15 minutes is in the future. An expired PREMIUM plan reads as FREE (the other application
 * writes that downgrade at its next sign-in; AuctionHub only reads it). Returns [sql, params] for the SELECT list.
 */
const userColumns = (tz) => {
  const [now, p] = legacyNow(tz);
  return [`id, email, password_hash AS passwordHash, full_name AS fullName, phone_number AS phone,
  IFNULL(role, 'USER') AS role,
  IF(account_type = 'PREMIUM' AND plan_expiry_date IS NOT NULL AND plan_expiry_date < ${now}, 'FREE', IFNULL(account_type, 'FREE')) AS accountType,
  plan_expiry_date AS planExpiry,
  CAST(blocked AS UNSIGNED) AS blocked,
  IFNULL(failed_attempt, 0) AS failedAttempt,
  lock_time IS NOT NULL AS lockTimeSet,
  (lock_time IS NOT NULL AND lock_time + INTERVAL ${LOCKOUT.minutes} MINUTE > ${now}) AS locked,
  CAST(is_email_verified AS UNSIGNED) AS emailVerified, created_at AS createdAt`, [...p, ...p, ...p]];
};

const toUser = (r) => r && ({
  id: Number(r.id),
  email: r.email,
  passwordHash: r.passwordHash,
  fullName: r.fullName,
  phone: r.phone,
  role: r.role ?? 'USER',
  accountType: r.accountType ?? 'FREE',
  planExpiry: r.planExpiry ?? null,
  blocked: Number(r.blocked) === 1,
  failedAttempt: Number(r.failedAttempt ?? 0),
  lockTimeSet: Number(r.lockTimeSet) === 1,
  locked: Number(r.locked) === 1,
  emailVerified: Number(r.emailVerified) === 1,
  createdAt: r.createdAt ?? null,
});

async function inTransaction(getPool, fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** A UTC column shown in the other application's clock, like plan_expiry_date. */
const legacyFromUtc = (tz, col) => (tz === 'SYSTEM'
  ? [`(${col} + INTERVAL TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) SECOND)`, []]
  : [`CONVERT_TZ(${col}, '+00:00', ?)`, [tz]]);
/** Before migrations 004 and 007 (or without the grant) there are no Auctions2.0 purchases to read. */
const NO_PAYMENTS_TABLE = new Set(['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_BAD_FIELD_ERROR']);
let warnedNoPayments = false;
const later = (a, b) => (!a ? b : !b ? a : (String(b) > String(a) ? b : a));

/**
 * @param opts.legacyTimeZone  the other application's clock (legacyClock.js)
 * @param opts.paidModesFor    (userId) => which Razorpay modes count for this account (payments/paymentMode.js); default live only
 * @param opts.otherPremiumVerified (userId) => whether a person verified the Premium the other application gave; default nobody
 */
export function createSessionRepository(getPool, { legacyTimeZone = 'SYSTEM', paidModesFor = () => ['live'], otherPremiumVerified = () => false } = {}) {
  const q = async (sql, params) => (await getPool().query(sql, params))[0];
  const [cols, colParams] = userColumns(legacyTimeZone);
  const [now, nowParams] = legacyNow(legacyTimeZone);
  const [paidEnd, paidEndParams] = legacyFromUtc(legacyTimeZone, 'MAX(access_ends_at)');
  const [paidStart, paidStartParams] = legacyFromUtc(legacyTimeZone, 'MIN(access_starts_at)');

  /**
   * Premium bought in Auctions2.0 (decision 28 Dec 2026: the shared users table is NOT written). A paid order whose
   * period is running now makes the account PREMIUM here; renewals bought early follow on, so the expiry is the latest
   * end. A fully refunded order gives nothing. Premium the other application gave (users.account_type /
   * plan_expiry_date) counts only for a verified account (owner's decision 29 Dec 2026), and is then combined:
   * whichever runs longer. Read-only.
   */
  async function withPurchasedAccess(stored) {
    if (!stored) return stored;
    const user = otherPremiumVerified(stored.id) ? stored : { ...stored, accountType: 'FREE', planExpiry: null };
    let row;
    try {
      [row] = await q(
        `SELECT SUM(access_starts_at <= UTC_TIMESTAMP(6)) AS running, ${paidEnd} AS endsAt, ${paidStart} AS startsAt
           FROM auctionhub_payment_orders
          WHERE user_id = ? AND status = 'paid' AND refunded_at IS NULL AND mode IN (?) AND access_ends_at > UTC_TIMESTAMP(6)`,
        [...paidEndParams, ...paidStartParams, user.id, paidModesFor(user.id)],
      );
    } catch (e) {
      if (NO_PAYMENTS_TABLE.has(e.code)) {
        if (!warnedNoPayments) console.warn(`[auth] purchased Premium can't be read (${e.code}): check migrations 004 and 007 and the auth account's grants.`);
        warnedNoPayments = true;
        return user;
      }
      throw e;
    }
    if (!row?.endsAt) return user;
    const endsAt = String(row.endsAt).slice(0, 19);
    const ownPremium = user.accountType === 'PREMIUM';
    // Running now, or (for Premium the other application gave) starting when that period ends: a purchase made while
    // that Premium runs is placed after it (payments.repository.js), so the two follow on without a gap.
    const followsOn = ownPremium && user.planExpiry && String(row.startsAt).slice(0, 19) <= String(user.planExpiry).slice(0, 19);
    if (!(Number(row.running) > 0) && !followsOn) return user;
    return { ...user, accountType: 'PREMIUM', planExpiry: ownPremium ? later(user.planExpiry, endsAt) : endsAt };
  }

  return {
    // ------------------------------------------------------------------ users
    async findUserByEmail(email) {
      return withPurchasedAccess(toUser((await q(`SELECT ${cols} FROM auctionhub_users WHERE email = ? LIMIT 1`, [...colParams, email]))[0]));
    },
    async findUserById(id) {
      return withPurchasedAccess(toUser((await q(`SELECT ${cols} FROM auctionhub_users WHERE id = ? LIMIT 1`, [...colParams, id]))[0]));
    },

    // ------------------------------------------------------------------ lock-out (the other application's columns)
    /**
     * One wrong password, counted atomically like the other application: failed_attempt + 1, and lock_time set when it
     * reaches 5. Only while no lock is recorded (lock_time IS NULL), as there. MySQL evaluates SET left to right, so
     * the IF sees the incremented count; LAST_INSERT_ID(expr) returns it without a second query.
     * → { attempts, locked } or null when a lock was already recorded.
     */
    async recordFailedLogin(userId) {
      const [res] = await getPool().query(
        `UPDATE auctionhub_users SET failed_attempt = LAST_INSERT_ID(IFNULL(failed_attempt, 0) + 1),
                          lock_time = IF(failed_attempt >= ?, ${now}, lock_time),
                          updated_at = ${now}
          WHERE id = ? AND lock_time IS NULL`,
        [LOCKOUT.maxAttempts, ...nowParams, ...nowParams, userId],
      );
      if (res.affectedRows !== 1) return null;
      const attempts = Number(res.insertId);
      return { attempts, locked: attempts >= LOCKOUT.maxAttempts };
    },
    /** After a correct password, or when a recorded lock has run out: failed_attempt 0, lock_time NULL. */
    async clearFailedLogins(userId) {
      await q(`UPDATE auctionhub_users SET failed_attempt = 0, lock_time = NULL, updated_at = ${now} WHERE id = ?`, [...nowParams, userId]);
    },
    async phoneUsedByOther(userId, tenDigits) {
      return (await q('SELECT 1 FROM auctionhub_users WHERE phone_number IN (?) AND id <> ? LIMIT 1', [phoneVariants(tenDigits), userId])).length > 0;
    },
    /** phone_number is written only when a phone is given; otherwise the column isn't named, so it can't change. */
    async updateProfile(userId, { fullName, phone }) {
      if (phone === undefined) {
        await q(`UPDATE auctionhub_users SET full_name = ?, updated_at = ${now} WHERE id = ?`, [fullName, ...nowParams, userId]);
        return;
      }
      await q(`UPDATE auctionhub_users SET full_name = ?, phone_number = ?, updated_at = ${now} WHERE id = ?`, [fullName, `+91${phone}`, ...nowParams, userId]);
    },
    /** New password + revoke every session, atomically. */
    async changePassword(userId, passwordHash, reason = 'password_change') {
      await inTransaction(getPool, async (c) => {
        await c.query(`UPDATE auctionhub_users SET password_hash = ?, updated_at = ${now} WHERE id = ?`, [passwordHash, ...nowParams, userId]);
        await c.query(
          `UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`, [reason, userId],
        );
      });
    },

    // ------------------------------------------------------------------ refresh tokens
    async insertRefreshToken({ userId, familyId, tokenHash, rememberMe, ttlDays, familyExpiresAt, userAgent, passwordFp }) {
      await q(
        `INSERT INTO auctionhub_refresh_tokens
           (user_id, family_id, token_hash, remember_me, expires_at, family_expires_at, created_at, user_agent, password_fp)
         VALUES (?, ?, ?, ?, LEAST(UTC_TIMESTAMP(6) + INTERVAL ? DAY, ?), ?, UTC_TIMESTAMP(6), ?, ?)`,
        [userId, familyId, tokenHash, rememberMe ? 1 : 0, ttlDays, familyExpiresAt, familyExpiresAt, userAgent, passwordFp],
      );
    },
    async findRefreshToken(tokenHash) {
      const [r] = await q(
        `SELECT id, user_id AS userId, family_id AS familyId, remember_me AS rememberMe, password_fp AS passwordFp,
                DATE_FORMAT(family_expires_at, '%Y-%m-%d %H:%i:%s.%f') AS familyExpiresAt,
                (expires_at <= UTC_TIMESTAMP(6)) AS expired, (family_expires_at <= UTC_TIMESTAMP(6)) AS familyExpired,
                used_at IS NOT NULL AS used, revoked_at IS NOT NULL AS revoked,
                TIMESTAMPDIFF(SECOND, used_at, UTC_TIMESTAMP(6)) AS usedSecondsAgo
           FROM auctionhub_refresh_tokens WHERE token_hash = ? LIMIT 1`, [tokenHash],
      );
      if (!r) return null;
      return {
        id: Number(r.id), userId: Number(r.userId), familyId: r.familyId, rememberMe: Number(r.rememberMe) === 1, passwordFp: r.passwordFp,
        familyExpiresAt: r.familyExpiresAt, expired: Number(r.expired) === 1, familyExpired: Number(r.familyExpired) === 1,
        used: Number(r.used) === 1, revoked: Number(r.revoked) === 1,
        usedSecondsAgo: r.usedSecondsAgo == null ? null : Number(r.usedSecondsAgo),
      };
    },
    /** Marks the old token used and inserts its successor. Returns false if someone else rotated it first. */
    async rotateRefreshToken(oldId, next) {
      return inTransaction(getPool, async (c) => {
        const [res] = await c.query(
          'UPDATE auctionhub_refresh_tokens SET used_at = UTC_TIMESTAMP(6) WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', [oldId],
        );
        if (res.affectedRows !== 1) return false;
        await c.query(
          `INSERT INTO auctionhub_refresh_tokens
             (user_id, family_id, token_hash, remember_me, expires_at, family_expires_at, created_at, user_agent, password_fp)
           VALUES (?, ?, ?, ?, LEAST(UTC_TIMESTAMP(6) + INTERVAL ? DAY, ?), ?, UTC_TIMESTAMP(6), ?, ?)`,
          [next.userId, next.familyId, next.tokenHash, next.rememberMe ? 1 : 0, next.ttlDays, next.familyExpiresAt, next.familyExpiresAt, next.userAgent, next.passwordFp],
        );
        return true;
      });
    },
    async revokeFamily(familyId, reason) {
      await q(`UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = ?
                WHERE family_id = ? AND revoked_at IS NULL`, [reason, familyId]);
    },
    async revokeAllForUser(userId, reason) {
      await q(`UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = ?
                WHERE user_id = ? AND revoked_at IS NULL`, [reason, userId]);
    },
    /** One row per active sign-in (the current, unrotated token of each family). */
    async listSessions(userId) {
      const rows = await q(
        `SELECT t.family_id AS id, t.user_agent AS userAgent, t.remember_me AS rememberMe,
                DATE_FORMAT(f.started, '%Y-%m-%dT%H:%i:%sZ') AS startedAt,
                DATE_FORMAT(t.created_at, '%Y-%m-%dT%H:%i:%sZ') AS lastActiveAt
           FROM auctionhub_refresh_tokens t
           JOIN (SELECT family_id, MIN(created_at) AS started FROM auctionhub_refresh_tokens WHERE user_id = ? GROUP BY family_id) f
             ON f.family_id = t.family_id
          WHERE t.user_id = ? AND t.used_at IS NULL AND t.revoked_at IS NULL AND t.expires_at > UTC_TIMESTAMP(6)
          ORDER BY t.created_at DESC LIMIT 50`, [userId, userId],
      );
      return rows.map((r) => ({ ...r, rememberMe: Number(r.rememberMe) === 1 }));
    },
    async revokeSession(userId, familyId) {
      const [res] = await getPool().query(
        `UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = 'logout'
          WHERE user_id = ? AND family_id = ? AND revoked_at IS NULL`, [userId, familyId],
      );
      return res.affectedRows > 0;
    },

    // ------------------------------------------------------------------ password resets
    /** Invalidates the user's older links and stores a new one; `send` runs before commit. */
    async createPasswordReset(userId, tokenHash, ttlMinutes, send) {
      await inTransaction(getPool, async (c) => {
        await c.query('UPDATE auctionhub_password_resets SET used_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND used_at IS NULL', [userId]);
        await c.query(
          `INSERT INTO auctionhub_password_resets (user_id, token_hash, expires_at, created_at)
           VALUES (?, ?, UTC_TIMESTAMP(6) + INTERVAL ? MINUTE, UTC_TIMESTAMP(6))`, [userId, tokenHash, ttlMinutes],
        );
        await send();
      });
    },
    async isResetTokenValid(tokenHash) {
      return (await q(`SELECT 1 FROM auctionhub_password_resets
                        WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(6) LIMIT 1`, [tokenHash])).length > 0;
    },
    /** Sets the password, uses up the link and signs out every session. Returns the user id or null. */
    async applyPasswordReset(tokenHash, passwordHash) {
      return inTransaction(getPool, async (c) => {
        const [[row]] = await c.query(
          `SELECT id, user_id AS userId FROM auctionhub_password_resets
            WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(6) FOR UPDATE`, [tokenHash],
        );
        if (!row) return null;
        await c.query('UPDATE auctionhub_password_resets SET used_at = UTC_TIMESTAMP(6) WHERE id = ?', [row.id]);
        await c.query(`UPDATE auctionhub_users SET password_hash = ?, updated_at = ${now} WHERE id = ?`, [passwordHash, ...nowParams, row.userId]);
        await c.query(`UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = 'password_reset'
                        WHERE user_id = ? AND revoked_at IS NULL`, [row.userId]);
        return Number(row.userId);
      });
    },

    // ------------------------------------------------------------------ saved auctions
    async savedAuctionIds(userId) {
      return (await q('SELECT DISTINCT auction_id AS id FROM auctionhub_saved_auctions WHERE user_id = ? AND auction_id IS NOT NULL', [userId]))
        .map((r) => Number(r.id));
    },
    /** Saved listings joined to auctions. `columns` is the fixed card column list from auctionMapper. */
    async listSavedAuctions(userId, columns, limit, offset) {
      const cols = columns.map((c) => `a.\`${c}\``).join(', ');
      const [rows, [{ total }]] = await Promise.all([
        q(`SELECT ${cols} FROM auctions a
             JOIN (SELECT DISTINCT auction_id FROM auctionhub_saved_auctions WHERE user_id = ?) s ON s.auction_id = a.id
            WHERE a.is_active = 1 ORDER BY a.auction_date IS NULL, a.auction_date DESC, a.id DESC LIMIT ? OFFSET ?`, [userId, limit, offset]),
        q(`SELECT COUNT(*) AS total FROM auctions a
             JOIN (SELECT DISTINCT auction_id FROM auctionhub_saved_auctions WHERE user_id = ?) s ON s.auction_id = a.id
            WHERE a.is_active = 1`, [userId]),
      ]);
      return { rows, total: Number(total) };
    },
    async auctionIsActive(auctionId) {
      return (await q('SELECT 1 FROM auctions WHERE id = ? AND is_active = 1 LIMIT 1', [auctionId])).length > 0;
    },
    /** Idempotent: the table has no unique key, so check under a lock before inserting. */
    async saveAuction(userId, auctionId) {
      await inTransaction(getPool, async (c) => {
        const [found] = await c.query('SELECT 1 FROM auctionhub_saved_auctions WHERE user_id = ? AND auction_id = ? LIMIT 1 FOR UPDATE', [userId, auctionId]);
        if (!found.length) await c.query('INSERT INTO auctionhub_saved_auctions (user_id, auction_id) VALUES (?, ?)', [userId, auctionId]);
      });
    },
    async unsaveAuction(userId, auctionId) {
      await q('DELETE FROM auctionhub_saved_auctions WHERE user_id = ? AND auction_id = ?', [userId, auctionId]);
    },
  };
}
