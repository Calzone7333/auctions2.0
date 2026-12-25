/**
 * What the AuctionHub sign-in account (AUTH_DB_USER) may do, checked from `SHOW GRANTS` before sign-in or
 * registration is allowed (minimum-change plan, 25 Dec 2026, item A4).
 *
 * The account may INSERT new rows into `users` but must not be able to change or delete ANY existing row in a
 * table it shares with the other application. It may write only AuctionHub's own tables. Allowed, and nothing else:
 *
 *   users                       SELECT, INSERT   (column lists are fine; docs/dba-requirements.md §2.2)
 *   user_saved_auctions         SELECT
 *   auctions                    SELECT
 *   auctionhub_refresh_tokens   SELECT, INSERT, UPDATE, DELETE
 *   auctionhub_password_resets  SELECT, INSERT, UPDATE, DELETE   (only used once migration 003 is approved)
 *
 * Everything else is reported, and sign-in and registration stay off:
 * UPDATE/DELETE on an existing table, any access to other tables (payments, auctionhub_admins, ...),
 * schema-wide or server-wide privileges, other databases, WITH GRANT OPTION, roles and proxy grants
 * (their privileges can't be seen here).
 *
 * Turning account changes on later (features.js) would need UPDATE on `users`, so it needs a code change here too.
 * Pure function so it can be unit-tested without a database. Messages contain privilege and table names only.
 */
export const AUTH_TABLE_PRIVILEGES = Object.freeze({
  users: ['SELECT', 'INSERT'],
  user_saved_auctions: ['SELECT'],
  auctions: ['SELECT'],
  auctionhub_refresh_tokens: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  auctionhub_password_resets: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
});

const unquote = (s) => s.replace(/[`'"]/g, '');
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
    const extra = privs.filter((p) => !allowed.includes(p));
    if (extra.length) problems.push(`${extra.join(', ')} on ${table} (allowed: ${allowed.join(', ')})`);
  }
  return [...new Set(problems)];
}
