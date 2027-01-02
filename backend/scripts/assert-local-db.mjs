#!/usr/bin/env node
/**
 * Local-development guard: run BEFORE the backend starts (npm run dev / dev:localcopy / dev:local).
 * Refuses (exit 1) unless every database connection of the loaded env file points at the local test MySQL
 * (127.0.0.1:33306) with a restricted LOCAL account, never the production database, the SSH tunnel or a privileged user.
 * Checks the settings only: it opens no connection. Prints key names and reasons, never a value of a secret.
 *
 *   node --env-file=.env.localcopy scripts/assert-local-db.mjs && node --watch --env-file=.env.localcopy src/server.js
 */
import { pathToFileURL } from 'node:url';

export const LOCAL_HOSTS = Object.freeze(['127.0.0.1', 'localhost', '::1']);
export const LOCAL_PORT = '33306';
export const PRODUCTION_DATABASES = Object.freeze(['aquection_db']);
/**
 * Accounts are allow-listed, not deny-listed: every configured *_USER must be one of the restricted local accounts,
 * named ahl_<role> (.env.localcopy, aquection_db_local) or dev_<role> (.env.localdev, auctionhub_dev). Any other name
 * (a production account, an admin account, a typo) is refused, so no real server's account name needs to appear here.
 */
export const LOCAL_ACCOUNT = /^(ahl|dev)_[a-z0-9_]{1,40}$/;
/** MySQL's own administrative accounts: refused with a clearer message (they would fail LOCAL_ACCOUNT anyway). */
export const SYSTEM_ACCOUNTS = Object.freeze(['root', 'debian-sys-maint', 'mysql.sys', 'mysql.session', 'mysql.infoschema']);
/** Every pool the backend opens: the prefix of its *_USER key, and the prefix of its optional host/port overrides. */
export const POOLS = Object.freeze([
  { user: 'DB_USER', prefix: 'DB' },
  { user: 'AUTH_DB_USER', prefix: 'AUTH_DB' },
  { user: 'ADMIN_DB_USER', prefix: 'ADMIN_DB' },
  { user: 'ADMIN_READ_DB_USER', prefix: 'ADMIN_READ_DB' },
  { user: 'DB_WRITE_USER', prefix: 'DB_WRITE' },
  { user: 'PAY_DB_USER', prefix: 'PAY_DB' },
]);

const str = (v) => String(v ?? '').trim();

/** Pure: the list of reasons this environment is not a safe local one (empty = safe). */
export function localDbProblems(e = process.env) {
  const problems = [];
  if (str(e.NODE_ENV).toLowerCase() === 'production') problems.push('NODE_ENV is production');
  const host = str(e.DB_HOST).toLowerCase();
  const port = str(e.DB_PORT);
  const name = str(e.DB_NAME).toLowerCase();
  if (!LOCAL_HOSTS.includes(host)) problems.push('DB_HOST is not the local machine');
  if (port !== LOCAL_PORT) problems.push(`DB_PORT is not the local test MySQL port ${LOCAL_PORT} (a tunnel or another server)`);
  if (!name) problems.push('DB_NAME is not set');
  if (PRODUCTION_DATABASES.includes(name)) problems.push('DB_NAME is the production database');
  for (const key of ['DB_ALLOW_PRIVILEGED_USER']) if (['1', 'true', 'yes', 'on'].includes(str(e[key]).toLowerCase())) problems.push(`${key} is on`);
  if (!str(e.DB_USER)) problems.push('DB_USER is not set');
  for (const { user, prefix } of POOLS) {
    const u = str(e[user]).toLowerCase();
    if (u && SYSTEM_ACCOUNTS.includes(u)) problems.push(`${user} is a privileged account`);
    else if (u && !LOCAL_ACCOUNT.test(u)) problems.push(`${user} is not a restricted local account (ahl_* or dev_*)`);
    // A pool may override host/port/name (e.g. AUTH_DB_HOST). Those must be local too.
    const h = str(e[`${prefix}_HOST`]).toLowerCase(); const p = str(e[`${prefix}_PORT`]); const n = str(e[`${prefix}_NAME`]).toLowerCase();
    if (prefix !== 'DB' && h && !LOCAL_HOSTS.includes(h)) problems.push(`${prefix}_HOST is not the local machine`);
    if (prefix !== 'DB' && p && p !== LOCAL_PORT) problems.push(`${prefix}_PORT is not ${LOCAL_PORT}`);
    if (prefix !== 'DB' && n && PRODUCTION_DATABASES.includes(n)) problems.push(`${prefix}_NAME is the production database`);
  }
  if (str(e.PAYMENTS_MODE).toLowerCase() === 'live') problems.push('PAYMENTS_MODE is live');
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = localDbProblems();
  if (problems.length) {
    console.error('[local-guard] REFUSED: this is not a safe local database configuration.');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('[local-guard] Use: npm run dev (loads .env.localcopy). Never start local development with backend/.env.');
    process.exit(1);
  }
  console.log(`[local-guard] ok: ${str(process.env.DB_NAME)} on ${str(process.env.DB_HOST)}:${str(process.env.DB_PORT)}`);
}
