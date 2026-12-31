/**
 * What the AuctionHub sign-in account (AUTH_DB_USER) may do, checked from `SHOW GRANTS` before sign-in or
 * registration is allowed (minimum-change plan, 25 Dec 2026, item A4).
 *
 * The account may INSERT new rows into `users` and change only the columns the other application's sign-in and
 * email verification change (decision 28 Dec 2026). It must not be able to delete any row, or change any other column
 * of a table it shares with the other application. Allowed, and nothing else:
 *
 *   users                       SELECT, INSERT   (column lists are fine; docs/dba-requirements.md §2.2)
 *                               UPDATE only on the columns in AUCTIONHUB_USERS_UPDATE_COLUMNS, as a column-level grant
 *   user_saved_auctions         SELECT
 *   auctions                    SELECT
 *   auctionhub_refresh_tokens   SELECT, INSERT, UPDATE, DELETE
 *   auctionhub_registrations    SELECT, INSERT, UPDATE   (no DELETE)
 *   auctionhub_payment_orders   SELECT (column list: user_id, status, mode, access_starts_at, access_ends_at, refunded_at), after 004 and 007
 *   auctionhub_password_resets  SELECT, INSERT, UPDATE, DELETE   (only used once migration 003 is approved)
 *
 * Everything else is reported, and sign-in and registration stay off:
 * UPDATE/DELETE on an existing table, any access to other tables (payments, auctionhub_admins, ...),
 * schema-wide or server-wide privileges, other databases, WITH GRANT OPTION, roles and proxy grants
 * (their privileges can't be seen here).
 *
 * Turning account changes on later (features.js) would need UPDATE on more `users` columns, so it needs a code change
 * here too.
 * Pure function so it can be unit-tested without a database. Messages contain privilege and table names only.
 */
export const AUTH_TABLE_PRIVILEGES = Object.freeze({
  auctionhub_users: ['SELECT', 'INSERT', 'UPDATE'],
  auctionhub_saved_auctions: ['SELECT', 'INSERT', 'DELETE'],
  auctions: ['SELECT'],
  auctionhub_refresh_tokens: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  // Which accounts Auctions2.0 registered (migration 001). A record only; no DELETE needed.
  auctionhub_registrations: ['SELECT', 'INSERT', 'UPDATE'],
  // Premium bought in Auctions2.0 (migration 004): read the paid periods only. Optional: before 004 it isn't granted.
  auctionhub_payment_orders: ['SELECT'],
  auctionhub_password_resets: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
});

/** Lock-out (failed_attempt, lock_time), email verification (is_email_verified, email_verification_token), updated_at. */
export const AUCTIONHUB_USERS_UPDATE_COLUMNS = Object.freeze(['failed_attempt', 'lock_time', 'full_name', 'phone_number', 'password_hash', 'is_email_verified', 'email_verification_token', 'updated_at']);

const unquote = (s) => s.replace(/[`'"]/g, '');
/** "SELECT (`id`, `email`), UPDATE (`lock_time`)" → [{ name: 'SELECT', columns: ['id','email'] }, { name: 'UPDATE', columns: ['lock_time'] }] */
function privilegeList(privs) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of privs) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^([A-Za-z ]+?)\s*(?:\((.*)\))?$/.exec(p);
    return { name: (m?.[1] ?? p).trim().toUpperCase(), columns: m?.[2] == null ? null : m[2].split(',').map((c) => unquote(c).trim().toLowerCase()) };
  });
}
/** "SELECT (`id`, `email`), INSERT (`email`)" → ['SELECT', 'INSERT'] */
const privilegeNames = (privs) => privs.replace(/\([^)]*\)/g, '').split(',').map((p) => p.trim().toUpperCase()).filter(Boolean);

export function findAuthGrantProblems(grantLines, database) {
  const problems = [];
  const db = String(database ?? '').toLowerCase();
  for (const raw of grantLines) {
    const line = String(raw).trim();
    if (!/^GRANT /i.test(line)) continue;
    if (/WITH GRANT OPTION/i.test(line)) problems.push('can grant privileges to others');
    const m = /^GRANT (.+?) ON (?:TABLE |FUNCTION |PROCEDURE )?(\S+) TO /i.exec(line);
    if (!m) { problems.push('has MySQL roles, whose privileges cannot be checked'); continue; }

    const privs = privilegeNames(m[1]);
    if (privs.includes('PROXY')) { problems.push('has a proxy grant, whose privileges cannot be checked'); continue; }
    const target = unquote(m[2]).toLowerCase();
    if (target === '*.*') {
      if (privs.some((p) => p !== 'USAGE')) problems.push(`server-wide ${privs.join(', ')}`);
      continue;
    }
    const dot = target.indexOf('.');
    const [schema, table] = dot === -1 ? ['', target] : [target.slice(0, dot), target.slice(dot + 1)];
    if (db && schema && schema !== db) { problems.push(`privileges on another database (${schema})`); continue; }
    if (table === '*') { problems.push(`schema-wide ${privs.join(', ')} on ${schema}.*`); continue; }

    const allowed = AUTH_TABLE_PRIVILEGES[table];
    if (!allowed) { problems.push(`${privs.join(', ')} on ${table}, which sign-in and registration don't use`); continue; }
    if (table === 'auctionhub_users') {
      const update = privilegeList(m[1]).filter((p) => p.name === 'UPDATE');
      for (const u of update) {
        if (!u.columns) { problems.push('UPDATE on every column of auctionhub_users (allowed: UPDATE on the sign-in and verification columns only)'); continue; }
        const other = u.columns.filter((c) => !AUCTIONHUB_USERS_UPDATE_COLUMNS.includes(c));
        if (other.length) problems.push(`UPDATE on auctionhub_users.${other.join(', auctionhub_users.')} (allowed: ${AUCTIONHUB_USERS_UPDATE_COLUMNS.join(', ')})`);
      }
    }
    const extra = privs.filter((p) => !allowed.includes(p) && !(table === 'auctionhub_users' && p === 'UPDATE'));
    if (extra.length) problems.push(`${extra.join(', ')} on ${table} (allowed: ${allowed.join(', ')})`);
  }
  return [...new Set(problems)];
}
