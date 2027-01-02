/**
 * The admin panel's ACCOUNT-DATA read connection: plan status, payments and saved auctions only. Auctions2.0 figures come
 * from auctionhub_users (id only: counts), auctionhub_saved_auctions and auctionhub_payment_orders/events; AuctionBank's
 * `users` / `user_saved_auctions` / `payments` are read as separately labelled totals (a separate system, ids overlap).
 *
 * Why separate: the public read account (DB_USER = auctionhub_ro, docs/dba-requirements.md §2.1) may read the four
 * public tables only. Payments and account data must never be readable by it. These admin pages therefore read
 * through `auctionhub_admin_ro` (docs/sql/auctionhub_admin_ro.grants.sql): column-level SELECT, no customer contact
 * columns, no email, no password hash, nothing else.
 *
 * Not configured (ADMIN_READ_DB_USER unset) → the pages keep using the main read pool, exactly as before.
 * Configured but unsafe or unreachable → those pages answer 503 ADMIN_DATA_UNAVAILABLE; everything else is unaffected.
 *
 * Safety, checked before the first query and every 60 s:
 *   - never hado, root, or any account another AuctionHub pool uses (DB_USER, DB_WRITE_USER, AUTH_DB_USER, ADMIN_DB_USER, PAY_DB_USER);
 *   - TLS or the pinned server key (config/dbTransport.js); allowPublicKeyRetrieval is always false;
 *   - SHOW GRANTS must contain only USAGE plus column-level SELECT within ALLOWED_COLUMNS;
 *   - every connection runs SET SESSION TRANSACTION READ ONLY.
 */
import mysql from 'mysql2/promise';
import { memoizeTtl } from '../utils/cache.js';
import { readDbTransport, transportConfigured, transportOptions } from '../config/dbTransport.js';
import { ApiError } from '../utils/ApiError.js';

/** Exactly the columns the admin insight queries read (src/admin/admin.insights.js, admin.purchases.js). */
export const ALLOWED_COLUMNS = Object.freeze({
  users: ['id', 'account_type', 'plan_expiry_date'],
  payments: ['id', 'amount', 'currency', 'status', 'description', 'created_at', 'order_id', 'payment_id', 'user_id'],
  user_saved_auctions: ['user_id', 'auction_id'],
  auctions: ['id', 'title', 'property_type', 'city_name', 'bank_name', 'is_active'],
  // Auctions2.0 members (migration 008) and their saved auctions (migration 011): counts only, so the id column alone.
  auctionhub_users: ['id'],
  auctionhub_saved_auctions: ['user_id', 'auction_id'],
  // This site's own payment tables, after migrations 004 and 007 (admin.purchases.js).
  auctionhub_payment_orders: ['id', 'receipt', 'user_id', 'plan_name', 'duration_months', 'amount_paise', 'currency', 'mode', 'status', 'razorpay_order_id', 'razorpay_payment_id',
    'confirmed_by', 'failure_code', 'paid_at', 'access_starts_at', 'access_ends_at', 'refunded_paise', 'refunded_at', 'created_at'],
  auctionhub_payment_events: ['id', 'event_type', 'mode', 'razorpay_order_id', 'razorpay_payment_id', 'outcome', 'received_at'],
});
const FORBIDDEN_USERS = new Set(['hado', 'root', 'debian-sys-maint']);
const int = (v, d) => (Number.isInteger(Number(v)) && String(v).trim() !== '' ? Number(v) : d);
const t = (v) => (typeof v === 'string' ? v.trim() : '');

export function readAdminReadConfig(e = process.env) {
  const user = t(e.ADMIN_READ_DB_USER);
  const cfg = {
    configured: Boolean(user),
    host: t(e.ADMIN_READ_DB_HOST) || t(e.DB_HOST),
    port: int(e.ADMIN_READ_DB_PORT || e.DB_PORT, 3306),
    database: t(e.ADMIN_READ_DB_NAME) || t(e.DB_NAME),
    user,
    password: e.ADMIN_READ_DB_PASSWORD ?? '',
    transport: readDbTransport(e, 'ADMIN_READ_DB'),
  };
  const problems = [];
  if (!cfg.configured) return { ...cfg, problems };
  if (!cfg.password) problems.push('ADMIN_READ_DB_PASSWORD is not set');
  if (FORBIDDEN_USERS.has(user.toLowerCase())) problems.push(`"${user}" may not be used for admin account-data reads`);
  for (const k of ['DB_USER', 'DB_WRITE_USER', 'AUTH_DB_USER', 'ADMIN_DB_USER', 'PAY_DB_USER']) {
    if (t(e[k]) && t(e[k]) === user) problems.push(`must be a different account from ${k}`);
  }
  if (!cfg.host || !cfg.database) problems.push('the database host and name are not set');
  if (!transportConfigured(cfg.transport)) problems.push('set ADMIN_READ_DB_SERVER_PUBLIC_KEY or ADMIN_READ_DB_SSL_CA (or the shared DB_SERVER_PUBLIC_KEY / DB_SSL_CA)');
  return { ...cfg, problems };
}

/** Pure: SHOW GRANTS lines → reasons the account is broader than auctionhub_admin_ro ([] when it is exact or narrower). */
export function findAdminReadGrantProblems(lines, database) {
  const problems = [];
  for (const line of lines) {
    const m = /^GRANT (.+?) ON (\S+) TO /i.exec(line);
    if (!m) { if (/^GRANT /i.test(line)) problems.push('has a role or proxy grant'); continue; }
    const target = m[2].replace(/`/g, '');
    if (/WITH GRANT OPTION/i.test(line)) problems.push(`can grant privileges (${target})`);
    if (target === '*.*') { if (m[1].trim().toUpperCase() !== 'USAGE') problems.push('has server-wide privileges'); continue; }
    const [db, table] = target.split('.');
    if (table === '*') { problems.push(`has schema-wide privileges on ${db}`); continue; }
    if (db !== database) { problems.push(`has privileges on another database (${db})`); continue; }
    const allowed = ALLOWED_COLUMNS[table];
    if (!allowed) { problems.push(`has privileges on ${table}`); continue; }
    // Split "SELECT (a, b), INSERT (c)" into privilege + optional column list.
    for (const [, priv, cols] of m[1].matchAll(/([A-Z][A-Z ]*?)\s*(?:\(([^)]*)\))?\s*(?:,|$)/gi)) {
      const p = priv.trim().toUpperCase();
      if (p !== 'SELECT') { problems.push(`has ${p} on ${table}`); continue; }
      if (cols === undefined) { problems.push(`can read every column of ${table}`); continue; }
      const extra = cols.split(',').map((c) => c.trim().replace(/`/g, '')).filter((c) => !allowed.includes(c));
      if (extra.length) problems.push(`can read ${table}.${extra.join(', ')}`);
    }
  }
  return [...new Set(problems)];
}

let pool;
let poolKey;
export function getAdminReadPool(cfg = readAdminReadConfig()) {
  if (cfg.problems.length) throw Object.assign(new Error(cfg.problems.join('; ')), { code: 'ADMIN_READ_NOT_CONFIGURED' });
  const key = `${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}`;
  if (!pool || poolKey !== key) {
    pool = mysql.createPool({
      host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password,
      ...transportOptions(cfg.transport),
      connectionLimit: 3, waitForConnections: true, dateStrings: true, decimalNumbers: false, supportBigNumbers: true, connectTimeout: 10_000,
    });
    pool.on('connection', (c) => { c.query('SET SESSION TRANSACTION READ ONLY', () => {}); });
    poolKey = key;
  }
  return pool;
}

/** → [] when the account is usable, otherwise reasons (privilege names only, never secrets). Never throws. */
export async function checkAdminRead({ cfg = readAdminReadConfig(), getPool = () => getAdminReadPool(cfg) } = {}) {
  if (cfg.problems.length) return cfg.problems;
  try {
    const [rows] = await getPool().query('SHOW GRANTS');
    return findAdminReadGrantProblems(rows.map((r) => Object.values(r)[0]), cfg.database);
  } catch (e) {
    return [`the admin read account could not be checked (${e.code ?? 'error'})`];
  }
}

/**
 * The query function the account-data insight methods use: `(sql, params) => rows`.
 * Unconfigured → `fallback` (the main read pool). Configured → checked account, else 503 ADMIN_DATA_UNAVAILABLE.
 */
export function createAccountQuery({ cfg = readAdminReadConfig(), fallback, check, getPool = () => getAdminReadPool(cfg), log = () => {} } = {}) {
  if (!cfg.configured) return fallback;
  const verify = check ?? memoizeTtl(() => checkAdminRead({ cfg, getPool }), 60_000);
  return async (sql, params) => {
    const problems = await verify();
    if (problems.length) {
      log(`[admin-read] account-data reads refused: ${problems.join('; ')}`);
      throw ApiError.unavailable("This page can't be shown: the admin read account isn't set up as approved.", 'ADMIN_DATA_UNAVAILABLE');
    }
    return (await getPool().query(sql, params))[0];
  };
}
