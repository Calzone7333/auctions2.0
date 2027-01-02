/**
 * SQL builders for the admin panel. Pure (no DB access) so they can be unit-tested; every value goes into params.
 * Only SELECT statements are built here. Status rules mirror deriveStatus() in utils/auctionMapper.js.
 */
import { categorySql, CATEGORY_RULES, OTHER_CATEGORY } from '../utils/auctionMapper.js';
import { escapeLike, statusSql } from '../services/auctionQuery.js';
import { OUTLIER_PRICE } from './admin.config.js';
import { LOCKOUT } from '../auth/auth.config.js';

/** CASE expression → 'tbc' | 'upcoming' | 'live' | 'closed' (same rule as deriveStatus). */
export function statusCase(now) {
  const today = now.slice(0, 10);
  return {
    sql: `(CASE WHEN auction_date IS NULL THEN 'tbc'
                WHEN auction_date > ? THEN 'upcoming'
                WHEN (auction_end_date IS NOT NULL AND auction_end_date > ?) OR (auction_end_date IS NULL AND DATE(auction_date) = ?) THEN 'live'
                ELSE 'closed' END)`,
    params: [now, now, today],
  };
}

/** auction_date range (Indian local dates, inclusive). Returns [] fragments when no range is given. */
export function rangeWhere({ from, to } = {}) {
  const where = []; const params = [];
  if (from) { where.push('auction_date >= ?'); params.push(`${from} 00:00:00`); }
  if (to) { where.push('auction_date <= ?'); params.push(`${to} 23:59:59.999999`); }
  return { where, params };
}

/** Group expressions for reports. Values are merged/cleaned afterwards in the service (cleanText, canonicalCity). */
export function groupExpr(groupBy) {
  switch (groupBy) {
    case 'bank': return { sql: "NULLIF(TRIM(bank_name), '')", params: [] };
    case 'city': return { sql: "NULLIF(TRIM(city_name), '')", params: [] };
    case 'category': return categorySql();
    case 'month': return { sql: "DATE_FORMAT(auction_date, '%Y-%m')", params: [] };
    case 'status': return { sql: 's', params: [], usesStatus: true };
    default: throw new Error(`unknown groupBy ${groupBy}`);
  }
}

/**
 * Totals per group: total, upcoming, live, completed, tbc, reserve (outliers excluded), next upcoming date.
 * Covers every row, listed or not (admins see the whole table); `inactive` counts rows hidden from the public site.
 */
export function buildGroupReport(groupBy, range, now) {
  const g = groupExpr(groupBy);
  const st = statusCase(now);
  const r = rangeWhere(range);
  const inner = g.usesStatus
    ? { select: `${st.sql} AS s`, params: [...st.params] }
    : { select: `${g.sql} AS g, ${st.sql} AS s`, params: [...g.params, ...st.params] };
  const groupCol = g.usesStatus ? 's' : 'g';
  return {
    sql: `SELECT ${groupCol} AS g, COUNT(*) AS total,
                 SUM(s = 'upcoming') AS upcoming, SUM(s = 'live') AS live, SUM(s = 'closed') AS completed, SUM(s = 'tbc') AS tbc,
                 SUM(is_active = 0) AS inactive,
                 SUM(CASE WHEN reserve_price <= ? THEN reserve_price END) AS reserve,
                 MIN(CASE WHEN s = 'upcoming' THEN auction_date END) AS nextAuction
            FROM (SELECT ${inner.select}, is_active, reserve_price, auction_date FROM auctions
                   ${r.where.length ? `WHERE ${r.where.join(' AND ')}` : ''}) t
           GROUP BY ${groupCol}`,
    params: [OUTLIER_PRICE, ...inner.params, ...r.params],
  };
}

/** Raw property_type values per category, so admins can see how the grouping rules place them (decision D5). */
export function buildCategoryTypes() {
  const c = categorySql();
  return {
    sql: `SELECT ${c.sql} AS slug, TRIM(property_type) AS t, COUNT(*) AS n FROM auctions
           WHERE property_type IS NOT NULL AND TRIM(property_type) <> '' GROUP BY slug, t`,
    params: c.params,
  };
}

export const CATEGORY_LIST = [...CATEGORY_RULES, OTHER_CATEGORY].map(({ slug, name }) => ({ slug, name }));

const AUCTION_SORT_SQL = {
  id: (o) => `id ${o}`,
  title: (o) => `COALESCE(NULLIF(TRIM(title), ''), TRIM(property_type)) IS NULL, COALESCE(NULLIF(TRIM(title), ''), TRIM(property_type)) ${o}, id ${o}`,
  bank: (o) => `NULLIF(TRIM(bank_name), '') IS NULL, TRIM(bank_name) ${o}, id ${o}`,
  city: (o) => `NULLIF(TRIM(city_name), '') IS NULL, TRIM(city_name) ${o}, id ${o}`,
  reservePrice: (o) => `reserve_price IS NULL, reserve_price ${o}, id ${o}`,
  auctionDate: (o) => `auction_date IS NULL, auction_date ${o}, id ${o}`,
  updatedAt: (o) => `updated_at ${o}, id ${o}`,
};
const DEFAULT_ORDER = { id: 'desc', title: 'asc', bank: 'asc', city: 'asc', reservePrice: 'desc', auctionDate: 'desc', updatedAt: 'desc' };

export const resolveOrder = (f) => f.order ?? DEFAULT_ORDER[f.sort] ?? 'desc';

/**
 * WHERE / ORDER BY for the admin auction table. Unlike the public listing it includes unlisted rows
 * (filter `listed`), and sorts by a whitelisted column only: `sort`/`order` never reach SQL as text.
 * @param ctx { now, cityVariants?: string[] }  cityVariants = raw DB spellings for f.city
 */
export function buildAdminAuctionQuery(f, ctx) {
  const where = ['1 = 1'];
  const params = [];
  const add = (sql, ...p) => { where.push(sql); params.push(...p); };

  if (f.listed === 'active') where.push('is_active = 1');
  if (f.listed === 'inactive') where.push('is_active = 0');
  const st = statusSql(f.status, ctx.now);
  if (st) add(st.sql, ...st.params);
  if (f.q) {
    add("CONCAT_WS(' ', id, property_id, title, locality, location, city_name, property_type, bank_name) LIKE ?", `%${escapeLike(f.q)}%`);
  }
  if (f.category) { const c = categorySql(); add(`${c.sql} = ?`, ...c.params, f.category); }
  if (f.city) {
    if (ctx.cityVariants?.length) add('TRIM(city_name) IN (?)', ctx.cityVariants);
    else add('TRIM(city_name) = ?', f.city);
  }
  if (f.bank) add('TRIM(bank_name) = ?', f.bank);
  const r = rangeWhere(f);
  r.where.forEach((w, i) => add(w, r.params[i]));

  const order = resolveOrder(f) === 'asc' ? 'ASC' : 'DESC';
  return { where: where.join(' AND '), params, orderBy: AUCTION_SORT_SQL[f.sort](order) };
}

// ---- Auctions2.0 members (auctionhub_users), read through the restricted sign-in account --------------------------
// Owner decision 31 Dec 2026: the member directory, its counts and Premium status come ONLY from Auctions2.0's own
// tables. AuctionBank's `users` / `user_saved_auctions` are a separate system whose ids overlap these, so they are
// never matched to a member by id. Premium = a running paid Auctions2.0 order; auctionhub_users.account_type is ignored.

/** `lock_time` is written in the sign-in clock (auth/legacyClock.js), so "now" is taken in that clock too. */
const lockNow = (tz) => (tz === 'SYSTEM' ? ['NOW(6)', []] : ["CONVERT_TZ(UTC_TIMESTAMP(6), '+00:00', ?)", [tz]]);
const lockedSql = (tz) => { const [now, p] = lockNow(tz); return [`(u.lock_time IS NOT NULL AND u.lock_time + INTERVAL ${LOCKOUT.minutes} MINUTE > ${now})`, p]; };

/**
 * Running paid periods per member, from auctionhub_payment_orders only. Its one `?` is the list of order modes that
 * count (live, plus test while the site is in test mode). Uses only the order columns the sign-in account may read.
 */
export const MEMBER_PREMIUM_JOIN = `LEFT JOIN (SELECT user_id, SUM(access_starts_at <= UTC_TIMESTAMP(6)) AS running, MAX(access_ends_at) AS endsAt
       FROM auctionhub_payment_orders
      WHERE status = 'paid' AND refunded_at IS NULL AND mode IN (?) AND access_ends_at > UTC_TIMESTAMP(6)
      GROUP BY user_id) p ON p.user_id = u.id`;
const PREMIUM = 'IFNULL(p.running, 0) > 0';

/** [sql, params]: the only member columns the panel reads. No password hash, token, lockout counter or phone. */
export function adminUserColumns(tz = 'SYSTEM') {
  const [locked, p] = lockedSql(tz);
  return [`u.id, u.full_name AS fullName, u.email, IFNULL(u.role, 'USER') AS role,
  IF(${PREMIUM}, 'PREMIUM', 'FREE') AS accountType, IF(${PREMIUM}, p.endsAt, NULL) AS planExpiry,
  CAST(u.blocked AS UNSIGNED) AS blocked, ${locked} AS locked,
  CAST(u.is_email_verified AS UNSIGNED) AS emailVerified, u.created_at AS createdAt`, p];
}
/** The column list in the default clock (kept for checks that read it as text). */
export const ADMIN_USER_COLUMNS = adminUserColumns()[0];

const USER_SORT_SQL = {
  createdAt: (o) => `u.created_at ${o}, u.id ${o}`,
  name: (o) => `u.full_name IS NULL, u.full_name ${o}, u.id ${o}`,
  email: (o) => `u.email ${o}, u.id ${o}`,
};

export function buildUserListQuery(f, tz = 'SYSTEM') {
  const where = ['1 = 1'];
  const params = [];
  const [locked, lp] = lockedSql(tz);
  if (f.q) { where.push('(u.full_name LIKE ? OR u.email LIKE ?)'); const like = `%${escapeLike(f.q)}%`; params.push(like, like); }
  if (f.role) { where.push("IFNULL(u.role, 'USER') = ?"); params.push(f.role); }
  if (f.accountType === 'PREMIUM') where.push(PREMIUM);
  if (f.accountType === 'FREE') where.push(`NOT (${PREMIUM})`);
  if (f.status === 'blocked') where.push('u.blocked = 1');
  if (f.status === 'locked') { where.push(`u.blocked = 0 AND ${locked}`); params.push(...lp); }
  if (f.status === 'active') { where.push(`u.blocked = 0 AND NOT ${locked}`); params.push(...lp); }
  const o = (f.order ?? (f.sort === 'createdAt' ? 'desc' : 'asc')) === 'asc' ? 'ASC' : 'DESC';
  return { where: where.join(' AND '), params, orderBy: USER_SORT_SQL[f.sort](o) };
}
