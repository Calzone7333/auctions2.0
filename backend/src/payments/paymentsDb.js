/**
 * The payments connection. Separate from the public read pool (config/db.js), which stays READ ONLY and is never used
 * here, so DB_READ_ONLY and DB_ALLOW_PRIVILEGED_USER keep their meaning. This account may reach AuctionHub's own two
 * payment tables only (docs/sql/auctionhub_pay.grants.sql); anything more, and payments stay off.
 */
import mysql from 'mysql2/promise';
import { transportOptions } from '../config/dbTransport.js';

export const ORDER_UPDATE_COLUMNS = Object.freeze(['status', 'razorpay_order_id', 'razorpay_payment_id', 'confirmed_by',
  'failure_code', 'paid_at', 'access_starts_at', 'access_ends_at', 'refunded_paise', 'refunded_at', 'updated_at']);
const TABLES = Object.freeze({
  auctionhub_payment_orders: ['SELECT', 'INSERT', 'UPDATE'],
  auctionhub_payment_events: ['SELECT', 'INSERT'],
});
/**
 * AuctionBank's users table: NO LONGER READ (Premium carry-over disabled, 31 Dec 2026). A column-level SELECT on these
 * columns is still tolerated so existing accounts keep working; it can be revoked. Anything more is refused. Never written.
 */
export const USERS_READ_COLUMNS = Object.freeze(['id', 'account_type', 'plan_expiry_date']);

/** "SELECT, UPDATE (`a`, `b`)" → [{ name: 'SELECT', columns: null }, { name: 'UPDATE', columns: ['a','b'] }] */
const privileges = (text) => [...text.matchAll(/([A-Za-z][A-Za-z ]*?)\s*(?:\(([^)]*)\))?\s*(?:,|$)/g)]
  .map((m) => ({ name: m[1].trim().toUpperCase(), columns: m[2] == null ? null : m[2].replace(/`/g, '').split(',').map((c) => c.trim().toLowerCase()) }));

/** Pure: SHOW GRANTS lines → reasons the account can do too much ([] when it is fine). Names privileges, never secrets. */
export function findPaymentGrantProblems(lines, database) {
  const problems = [];
  for (const raw of lines) {
    const line = String(raw);
    const m = /^GRANT (.+) ON (\S+) TO /i.exec(line);
    if (!m) { problems.push('has a role, whose privileges cannot be checked'); continue; }
    if (/WITH GRANT OPTION/i.test(line)) problems.push('can grant privileges to others');
    const privs = privileges(m[1]);
    const target = m[2].replace(/`/g, '');
    if (target === '*.*') {
      if (privs.some((p) => p.name !== 'USAGE')) problems.push('has server-wide privileges');
      continue;
    }
    const [schema, table] = target.split('.');
    if (schema === database && table === 'users') {
      for (const p of privs) {
        if (p.name !== 'SELECT' || !p.columns) problems.push(p.name === 'SELECT' ? 'can read every column of users' : `has ${p.name} on users`);
        else if (!p.columns.every((c) => USERS_READ_COLUMNS.includes(c))) problems.push('can read more columns of users than it needs');
      }
      continue;
    }
    const allowed = TABLES[table];
    if (schema !== database || !allowed) { problems.push(`has privileges on ${target}`); continue; }
    for (const p of privs) {
      if (!allowed.includes(p.name)) problems.push(`has ${p.name} on ${table}`);
      else if (p.name === 'UPDATE' && !(p.columns?.every((c) => ORDER_UPDATE_COLUMNS.includes(c)))) problems.push(`can change fixed columns of ${table}`);
    }
  }
  return [...new Set(problems)];
}

let pool;
export function getPaymentsPool(cfg) {
  if (!pool) {
    const { transport, ...conn } = cfg.db;
    pool = mysql.createPool({
      ...conn, ...transportOptions(transport),
      connectionLimit: 5, waitForConnections: true, dateStrings: true, supportBigNumbers: true, connectTimeout: 5_000,
    });
    // Razorpay gives a webhook 5 seconds. Fail (and let it retry) rather than queue behind a stuck lock.
    pool.on('connection', (c) => c.query('SET SESSION innodb_lock_wait_timeout = 3', () => {}));
  }
  return pool;
}
export async function closePaymentsDb() {
  const p = pool;
  pool = undefined;
  await p?.end();
}

/** → [] when the account and tables are ready, else reasons. Read-only checks. Never throws. */
export async function checkPaymentsDb(pool_, database) {
  try {
    const [grants] = await pool_.query('SHOW GRANTS FOR CURRENT_USER()');
    const problems = findPaymentGrantProblems(grants.map((r) => Object.values(r)[0]), database);
    if (problems.length) return problems.map((p) => `the payments database account ${p}`);
    const [tables] = await pool_.query(
      'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)', [Object.keys(TABLES)]);
    if (tables.length !== 2) return ['migration 004_auctionhub_payments has not been applied'];
    const [cols] = await pool_.query(
      `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
         AND ((TABLE_NAME = 'auctionhub_payment_orders' AND COLUMN_NAME IN ('refunded_paise', 'refunded_at'))
           OR (TABLE_NAME = 'auctionhub_payment_events' AND COLUMN_NAME = 'mode'))`);
    return cols.length === 3 ? [] : ['migration 007_auctionhub_payment_mode_refunds has not been applied'];
  } catch (e) {
    return [`the payments database is not reachable (${e.code ?? 'error'})`];
  }
}
