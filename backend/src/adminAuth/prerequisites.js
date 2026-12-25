import { ADMIN_TABLE, REQUIRED_ADMIN_COLUMNS, readAdminAuthConfig } from './adminAuth.config.js';
import { findPrivilegeProblems } from '../config/dbPrivileges.js';
import { transportConfigured } from '../config/dbTransport.js';

/** What must be true before anyone may sign in to the Admin Panel. Each item has a stable code. */
export const ADMIN_PREREQUISITES = {
  ADMIN_AUTH_NOT_APPROVED: "the owner's approval of the dedicated admin sign-in (ADMIN_AUTH_APPROVED)",
  ADMIN_DB_USER_NOT_CONFIGURED: 'a restricted MySQL user for admin sign-in (ADMIN_DB_USER / ADMIN_DB_PASSWORD)',
  ADMIN_DB_USER_FORBIDDEN: 'a dedicated admin MySQL user; the configured account is not allowed (privileged, read or public-auth account)',
  ADMIN_DB_USER_TOO_BROAD: 'an admin MySQL user limited to SELECT, INSERT, UPDATE on auctionhub_admins',
  ADMIN_DB_UNREACHABLE: 'a reachable database for the admin MySQL user',
  ADMIN_DB_TRANSPORT_NOT_CONFIGURED: 'a verified database connection for the admin MySQL user (ADMIN_DB_SERVER_PUBLIC_KEY or ADMIN_DB_SSL_CA)',
  ADMIN_MIGRATION_NOT_APPLIED: 'the approved admin table migration (002_auctionhub_admins)',
  ADMIN_JWT_SECRET_NOT_CONFIGURED: 'an admin session signing secret of at least 32 bytes, different from JWT_ACCESS_SECRET (ADMIN_JWT_SECRET)',
};
const item = (code, extra) => ({ code, message: ADMIN_PREREQUISITES[code] + (extra ? ` (${extra})` : '') });

export const adminJwtReady = (cfg) => Buffer.byteLength(cfg.jwt.secret, 'utf8') >= 32 && cfg.jwt.secret !== cfg.jwt.publicSecret;

/**
 * Grants the admin account may hold: USAGE, and SELECT/INSERT/UPDATE (whole table or column lists) on
 * aquection_db.auctionhub_admins only. Anything else (other tables, schema-wide rights, DELETE, DDL) is reported.
 */
export function findAdminGrantProblems(grantLines, database) {
  const problems = [...findPrivilegeProblems(grantLines)];
  for (const line of grantLines) {
    const m = /^GRANT (.+?) ON (\S+) TO /i.exec(line);
    if (!m) continue;
    const target = m[2].replace(/`/g, '');
    if (target === '*.*' && m[1].trim().toUpperCase() === 'USAGE') continue;
    if (target !== `${database}.${ADMIN_TABLE}`) { problems.push(`access outside ${ADMIN_TABLE} (${target})`); continue; }
    const privs = m[1].replace(/\([^)]*\)/g, '').split(',').map((p) => p.trim().toUpperCase());
    const extra = privs.filter((p) => !['SELECT', 'INSERT', 'UPDATE'].includes(p));
    if (extra.length) problems.push(`${extra.join(', ')} on ${ADMIN_TABLE}`);
  }
  return [...new Set(problems)];
}

/**
 * Returns the missing prerequisites (empty = ready). Database checks are read-only (SHOW GRANTS,
 * information_schema) and use only the admin account; skipped when it isn't configured.
 */
export async function checkAdminAuthPrerequisites({ cfg = readAdminAuthConfig(), getPool } = {}) {
  const missing = [];
  if (!cfg.approved) missing.push(item('ADMIN_AUTH_NOT_APPROVED'));

  const user = cfg.db.user.toLowerCase();
  if (!cfg.db.user || !cfg.db.password) {
    missing.push(item('ADMIN_DB_USER_NOT_CONFIGURED'));
    missing.push(item('ADMIN_MIGRATION_NOT_APPLIED', 'cannot be checked until the admin MySQL user exists'));
  } else if (cfg.forbiddenDbUsers.includes(user)) {
    missing.push(item('ADMIN_DB_USER_FORBIDDEN'));
    missing.push(item('ADMIN_MIGRATION_NOT_APPLIED', 'cannot be checked with a forbidden account'));
  } else if (!transportConfigured(cfg.db.transport)) {
    missing.push(item('ADMIN_DB_TRANSPORT_NOT_CONFIGURED'));
    missing.push(item('ADMIN_MIGRATION_NOT_APPLIED', 'cannot be checked until the connection is configured'));
  } else if (getPool) {
    try {
      const pool = getPool(cfg);
      const [grants] = await pool.query('SHOW GRANTS FOR CURRENT_USER()');
      const problems = findAdminGrantProblems(grants.map((r) => Object.values(r)[0]), cfg.db.database);
      if (problems.length) missing.push(item('ADMIN_DB_USER_TOO_BROAD', problems.join('; ')));
      const [cols] = await pool.query(
        'SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
        [ADMIN_TABLE],
      );
      const found = new Set(cols.map((c) => c.name));
      const absent = REQUIRED_ADMIN_COLUMNS.filter((c) => !found.has(c));
      if (!found.size) missing.push(item('ADMIN_MIGRATION_NOT_APPLIED', `table ${ADMIN_TABLE} not found`));
      else if (absent.length) missing.push(item('ADMIN_MIGRATION_NOT_APPLIED', `missing columns: ${absent.join(', ')}`));
    } catch (e) {
      missing.push(item('ADMIN_DB_UNREACHABLE', e.code ?? 'connection failed'));
    }
  }
  if (!adminJwtReady(cfg)) missing.push(item('ADMIN_JWT_SECRET_NOT_CONFIGURED'));
  return missing;
}
