/**
 * MySQL access for sign-in, sessions, email/password links, profile and saved auctions.
 * Only used after the session prerequisites pass, through the restricted AuctionHub account (authDb.js),
 * whose column-level grants are listed in docs/dba-requirements.md §2.2. All values use `?` placeholders.
 * Times are stored and compared in UTC (UTC_TIMESTAMP(6)), matching migration 001.
 *
 * Never selected or written: role/blocked/account_type/email updates, the other app's token and lockout
 * columns (reset_password_token, email_verification_token, failed_attempt, lock_time), payments.
 */
import { phoneVariants } from './account.repository.js';

const USER_COLUMNS = `id, email, password_hash AS passwordHash, full_name AS fullName, phone_number AS phone,
  role, account_type AS accountType, plan_expiry_date AS planExpiry,
  CAST(blocked AS UNSIGNED) AS blocked,
  (locked_until IS NOT NULL AND locked_until > UTC_TIMESTAMP(6)) AS locked,
  CAST(is_email_verified AS UNSIGNED) AS emailVerified, created_at AS createdAt`;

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

export function createSessionRepository(getPool) {
  const q = async (sql, params) => (await getPool().query(sql, params))[0];

  return {
    // ------------------------------------------------------------------ users
    async findUserByEmail(email) {
      return toUser((await q(`SELECT ${USER_COLUMNS} FROM users WHERE email = ? LIMIT 1`, [email]))[0]);
    },
    async findUserById(id) {
      return toUser((await q(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? LIMIT 1`, [id]))[0]);
    },
    async phoneUsedByOther(userId, tenDigits) {
      return (await q('SELECT 1 FROM users WHERE phone_number IN (?) AND id <> ? LIMIT 1', [phoneVariants(tenDigits), userId])).length > 0;
    },
    /** phone_number is written only when a phone is given; otherwise the column isn't named, so it can't change. */
    async updateProfile(userId, { fullName, phone }) {
      if (phone === undefined) {
        await q('UPDATE users SET full_name = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [fullName, userId]);
        return;
      }
      await q('UPDATE users SET full_name = ?, phone_number = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [fullName, `+91${phone}`, userId]);
    },
    /** New password + revoke every session, atomically. */
    async changePassword(userId, passwordHash, reason = 'password_change') {
      await inTransaction(getPool, async (c) => {
        await c.query('UPDATE users SET password_hash = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [passwordHash, userId]);
        await c.query(
          `UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`, [reason, userId],
        );
      });
    },

    // ------------------------------------------------------------------ refresh tokens
    async insertRefreshToken({ userId, familyId, tokenHash, rememberMe, ttlDays, familyExpiresAt, userAgent }) {
      await q(
        `INSERT INTO auctionhub_refresh_tokens
           (user_id, family_id, token_hash, remember_me, expires_at, family_expires_at, created_at, user_agent)
         VALUES (?, ?, ?, ?, LEAST(UTC_TIMESTAMP(6) + INTERVAL ? DAY, ?), ?, UTC_TIMESTAMP(6), ?)`,
        [userId, familyId, tokenHash, rememberMe ? 1 : 0, ttlDays, familyExpiresAt, familyExpiresAt, userAgent],
      );
    },
    async findRefreshToken(tokenHash) {
      const [r] = await q(
        `SELECT id, user_id AS userId, family_id AS familyId, remember_me AS rememberMe,
                DATE_FORMAT(family_expires_at, '%Y-%m-%d %H:%i:%s.%f') AS familyExpiresAt,
                (expires_at <= UTC_TIMESTAMP(6)) AS expired, (family_expires_at <= UTC_TIMESTAMP(6)) AS familyExpired,
                used_at IS NOT NULL AS used, revoked_at IS NOT NULL AS revoked,
                TIMESTAMPDIFF(SECOND, used_at, UTC_TIMESTAMP(6)) AS usedSecondsAgo
           FROM auctionhub_refresh_tokens WHERE token_hash = ? LIMIT 1`, [tokenHash],
      );
      if (!r) return null;
      return {
        id: Number(r.id), userId: Number(r.userId), familyId: r.familyId, rememberMe: Number(r.rememberMe) === 1,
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
             (user_id, family_id, token_hash, remember_me, expires_at, family_expires_at, created_at, user_agent)
           VALUES (?, ?, ?, ?, LEAST(UTC_TIMESTAMP(6) + INTERVAL ? DAY, ?), ?, UTC_TIMESTAMP(6), ?)`,
          [next.userId, next.familyId, next.tokenHash, next.rememberMe ? 1 : 0, next.ttlDays, next.familyExpiresAt, next.familyExpiresAt, next.userAgent],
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
        await c.query('UPDATE users SET password_hash = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [passwordHash, row.userId]);
        await c.query(`UPDATE auctionhub_refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoked_reason = 'password_reset'
                        WHERE user_id = ? AND revoked_at IS NULL`, [row.userId]);
        return Number(row.userId);
      });
    },

    // ------------------------------------------------------------------ saved auctions
    async savedAuctionIds(userId) {
      return (await q('SELECT DISTINCT auction_id AS id FROM user_saved_auctions WHERE user_id = ? AND auction_id IS NOT NULL', [userId]))
        .map((r) => Number(r.id));
    },
    /** Saved listings joined to auctions. `columns` is the fixed card column list from auctionMapper. */
    async listSavedAuctions(userId, columns, limit, offset) {
      const cols = columns.map((c) => `a.\`${c}\``).join(', ');
      const [rows, [{ total }]] = await Promise.all([
        q(`SELECT ${cols} FROM auctions a
             JOIN (SELECT DISTINCT auction_id FROM user_saved_auctions WHERE user_id = ?) s ON s.auction_id = a.id
            WHERE a.is_active = 1 ORDER BY a.auction_date IS NULL, a.auction_date DESC, a.id DESC LIMIT ? OFFSET ?`, [userId, limit, offset]),
        q(`SELECT COUNT(*) AS total FROM auctions a
             JOIN (SELECT DISTINCT auction_id FROM user_saved_auctions WHERE user_id = ?) s ON s.auction_id = a.id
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
        const [found] = await c.query('SELECT 1 FROM user_saved_auctions WHERE user_id = ? AND auction_id = ? LIMIT 1 FOR UPDATE', [userId, auctionId]);
        if (!found.length) await c.query('INSERT INTO user_saved_auctions (user_id, auction_id) VALUES (?, ?)', [userId, auctionId]);
      });
    },
    async unsaveAuction(userId, auctionId) {
      await q('DELETE FROM user_saved_auctions WHERE user_id = ? AND auction_id = ?', [userId, auctionId]);
    },
  };
}
