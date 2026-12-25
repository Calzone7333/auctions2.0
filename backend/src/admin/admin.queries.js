/**
 * SQL builders for the admin panel. Pure (no DB access) so they can be unit-tested; every value goes into params.
 * Only SELECT statements are built here. Status rules mirror deriveStatus() in utils/auctionMapper.js.
 */
import { categorySql, CATEGORY_RULES, OTHER_CATEGORY } from '../utils/auctionMapper.js';
import { escapeLike, statusSql } from '../services/auctionQuery.js';
import { OUTLIER_PRICE } from './admin.config.js';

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

// ---- users (restricted AuctionHub account; columns limited to the DBA grant in dba-requirements.md §2.2) ----

/** The only `users` columns the admin panel reads. No password hash, token, lockout counter or payment column. */
export const ADMIN_USER_COLUMNS = `id, full_name AS fullName, email, role, account_type AS accountType,
  plan_expiry_date AS planExpiry, CAST(blocked AS UNSIGNED) AS blocked,
  (locked_until IS NOT NULL AND locked_until > UTC_TIMESTAMP(6)) AS locked,
  CAST(is_email_verified AS UNSIGNED) AS emailVerified, created_at AS createdAt`;

const USER_SORT_SQL = {
  createdAt: (o) => `created_at ${o}, id ${o}`,
  name: (o) => `full_name IS NULL, full_name ${o}, id ${o}`,
  email: (o) => `email ${o}, id ${o}`,
};

export function buildUserListQuery(f) {
  const where = ['1 = 1'];
  const params = [];
  if (f.q) { where.push('(full_name LIKE ? OR email LIKE ?)'); const like = `%${escapeLike(f.q)}%`; params.push(like, like); }
  if (f.role) { where.push('role = ?'); params.push(f.role); }
  if (f.accountType) { where.push('account_type = ?'); params.push(f.accountType); }
  if (f.status === 'blocked') where.push('blocked = 1');
  if (f.status === 'locked') where.push('blocked = 0 AND locked_until IS NOT NULL AND locked_until > UTC_TIMESTAMP(6)');
  if (f.status === 'active') where.push('blocked = 0 AND (locked_until IS NULL OR locked_until <= UTC_TIMESTAMP(6))');
  const o = (f.order ?? (f.sort === 'createdAt' ? 'desc' : 'asc')) === 'asc' ? 'ASC' : 'DESC';
  return { where: where.join(' AND '), params, orderBy: USER_SORT_SQL[f.sort](o) };
}
