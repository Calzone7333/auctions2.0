/**
 * Database access for the admin panel. SELECT only.
 *  - Auction data uses the app's read pool (config/db.js): sessions are READ ONLY and the privilege guard runs first.
 *  - Member data uses the restricted sign-in account (auth/authDb.js) and reads ONLY Auctions2.0's own tables
 *    (auctionhub_users, auctionhub_saved_auctions, auctionhub_refresh_tokens, auctionhub_payment_orders). AuctionBank's
 *    `users` / `user_saved_auctions` are never read here: their ids overlap and they are a separate system.
 *    It never selects password_hash, tokens, lockout counters or payment details.
 */
import { CARD_COLUMNS, DETAIL_COLUMNS } from '../utils/auctionMapper.js';
import { MEMBER_PREMIUM_JOIN, adminUserColumns, buildAdminAuctionQuery, buildCategoryTypes, buildGroupReport, buildUserListQuery, statusCase } from './admin.queries.js';

const cols = (list) => list.map((c) => `\`${c}\``).join(', ');
const LIST_COLUMNS = cols([...CARD_COLUMNS, 'is_active', 'created_at', 'updated_at']);

/** @param query  (sql, params) => rows, the read-only query helper from config/db.js */
export function createAdminAuctionRepository(query) {
  return {
    async overview(now) {
      const st = statusCase(now);
      const [[row], [unassigned]] = await Promise.all([
        query(`SELECT COUNT(*) AS total, SUM(is_active = 0) AS inactive,
                      SUM(s = 'upcoming') AS upcoming, SUM(s = 'live') AS live, SUM(s = 'closed') AS completed, SUM(s = 'tbc') AS tbc
                 FROM (SELECT ${st.sql} AS s, is_active FROM auctions) t`, st.params),
        query("SELECT COUNT(*) AS n FROM auctions WHERE bank_name IS NULL OR TRIM(bank_name) = ''"),
      ]);
      return { ...row, unassignedBank: unassigned.n };
    },

    groupReport: (groupBy, range, now) => {
      const q = buildGroupReport(groupBy, range, now);
      return query(q.sql, q.params);
    },

    categoryTypes: () => { const q = buildCategoryTypes(); return query(q.sql, q.params); },

    recentActivity: (limit) => query(`SELECT ${LIST_COLUMNS} FROM auctions ORDER BY updated_at DESC, id DESC LIMIT ?`, [limit]),

    async list(filters, ctx) {
      const { where, params, orderBy } = buildAdminAuctionQuery(filters, ctx);
      const [rows, [{ total }]] = await Promise.all([
        query(`SELECT ${LIST_COLUMNS} FROM auctions WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, filters.limit, (filters.page - 1) * filters.limit]),
        query(`SELECT COUNT(*) AS total FROM auctions WHERE ${where}`, params),
      ]);
      return { rows, total: Number(total) };
    },

    /** One auction by id or property_id, listed or not, with its images and notices. */
    async findById(idOrPropertyId) {
      const isNumeric = /^\d{1,18}$/.test(idOrPropertyId);
      const [row] = await query(
        `SELECT ${cols([...DETAIL_COLUMNS, 'is_active', 'created_at'])} FROM auctions
          WHERE ${isNumeric ? 'id = ? OR ' : ''}property_id = ? LIMIT 1`,
        isNumeric ? [idOrPropertyId, idOrPropertyId] : [idOrPropertyId],
      );
      if (!row) return null;
      const [images, notices] = await Promise.all([
        query('SELECT image_url AS u FROM auction_images WHERE auction_id = ?', [row.id]),
        query('SELECT notice_url AS u FROM auction_notices WHERE auction_id = ?', [row.id]),
      ]);
      return { row, images: images.map((r) => r.u), notices: notices.map((r) => r.u) };
    },
  };
}

/**
 * @param getPool  () => restricted sign-in pool (auth/authDb.js)
 * @param opts.legacyTimeZone  the sign-in clock of lock_time (auth.config.js)
 * @param opts.premiumModes    () => order modes that count as Premium (live, plus test while the site is in test mode)
 */
export function createAdminUserRepository(getPool, { legacyTimeZone = 'SYSTEM', premiumModes = () => ['live'] } = {}) {
  const q = async (sql, params = []) => (await getPool().query(sql, params))[0];
  const modes = () => { const m = premiumModes(); return m.length ? m : ['live']; };
  return {
    async list(filters) {
      const { where, params, orderBy } = buildUserListQuery(filters, legacyTimeZone);
      const [cols, colParams] = adminUserColumns(legacyTimeZone);
      const [rows, [{ total }]] = await Promise.all([
        q(`SELECT ${cols} FROM auctionhub_users u ${MEMBER_PREMIUM_JOIN} WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          [...colParams, modes(), ...params, filters.limit, (filters.page - 1) * filters.limit]),
        q(`SELECT COUNT(u.id) AS total FROM auctionhub_users u ${MEMBER_PREMIUM_JOIN} WHERE ${where}`, [modes(), ...params]),
      ]);
      return { rows, total: Number(total) };
    },

    async findById(id) {
      const [cols, colParams] = adminUserColumns(legacyTimeZone);
      const [row] = await q(`SELECT ${cols}, u.phone_number AS phone, u.updated_at AS updatedAt
                               FROM auctionhub_users u ${MEMBER_PREMIUM_JOIN} WHERE u.id = ? LIMIT 1`, [...colParams, modes(), id]);
      if (!row) return null;
      const [[saved], [sessions]] = await Promise.all([
        q('SELECT COUNT(DISTINCT auction_id) AS n FROM auctionhub_saved_auctions WHERE user_id = ?', [id]),
        q(`SELECT COUNT(DISTINCT family_id) AS n FROM auctionhub_refresh_tokens
            WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(6)`, [id]),
      ]);
      return { ...row, savedAuctions: Number(saved.n), activeSessions: Number(sessions.n) };
    },

    /** Counts only: no names or emails. Premium = a running paid Auctions2.0 order. */
    async stats() {
      const [[s], months] = await Promise.all([
        q(`SELECT COUNT(u.id) AS total, SUM(IFNULL(u.role, 'USER') = 'ADMIN') AS admins, SUM(IFNULL(p.running, 0) > 0) AS premium,
                  SUM(u.blocked = 1) AS blocked, SUM(u.created_at >= UTC_TIMESTAMP(6) - INTERVAL 30 DAY) AS newLast30Days
             FROM auctionhub_users u ${MEMBER_PREMIUM_JOIN}`, [modes()]),
        q(`SELECT DATE_FORMAT(created_at, '%Y-%m') AS month, COUNT(id) AS n FROM auctionhub_users
            WHERE created_at >= DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL 5 MONTH, '%Y-%m-01') GROUP BY month ORDER BY month`),
      ]);
      return { ...s, months };
    },
  };
}
