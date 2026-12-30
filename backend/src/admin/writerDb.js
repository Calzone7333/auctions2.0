/**
 * The admin panel's WRITER connection (Add and Edit only). Separate from the read pool in config/db.js, which stays
 * READ ONLY. Proposed grants: docs/sql/auctionhub_writer.grants.sql (for DBA review, not executed).
 *
 * Refuses, before connecting:  no DB_WRITE_USER/PASSWORD · the account is hado, root or the read account (DB_USER).
 * Refuses, after SHOW GRANTS:  any server-wide or schema-wide privilege · DELETE, DDL, GRANT OPTION, LOCK, TRIGGER, …
 *                              · any privilege on a table other than auctions, auction_images, auction_notices, blogs,
 *                                auctionhub_pricing_plans.
 * Any refusal → the write routes answer 503 ADMIN_WRITER_UNAVAILABLE. Reasons name privileges, never secrets.
 *
 * Password exchange: MySQL 8 accounts use caching_sha2_password, which needs TLS or the server's RSA public key.
 * The key is never fetched over a plain connection (that would let a man in the middle read the password):
 * set DB_WRITE_SSL_CA (CA file: TLS with certificate checks) or DB_WRITE_SERVER_PUBLIC_KEY (the server's key file,
 * from SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key', pinned).
 */
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import { memoizeTtl } from '../utils/cache.js';

/** Tables the writer MAY have privileges on (none is required). auctionhub_pricing_plans: migration 005, SUPER_ADMIN only. */
export const WRITABLE_TABLES = Object.freeze(['auctions', 'auction_images', 'auction_notices', 'blogs', 'auctionhub_pricing_plans']);
const FORBIDDEN_USERS = new Set(['hado', 'root', 'debian-sys-maint']);
/** Privileges the writer must never hold on any table. Column-level INSERT (...) / UPDATE (...) and SELECT are fine. */
const FORBIDDEN_PRIVS = ['ALL PRIVILEGES', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'INDEX', 'REFERENCES', 'TRIGGER', 'EVENT',
  'LOCK TABLES', 'CREATE VIEW', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EXECUTE', 'GRANT OPTION', 'CREATE TEMPORARY TABLES'];

const int = (v, d) => (Number.isInteger(Number(v)) && String(v).trim() !== '' ? Number(v) : d);

export function readWriterConfig(e = process.env) {
  const cfg = {
    host: e.DB_WRITE_HOST || e.DB_HOST || '',
    port: int(e.DB_WRITE_PORT || e.DB_PORT, 3306),
    database: e.DB_WRITE_NAME || e.DB_NAME || '',
    user: (e.DB_WRITE_USER ?? '').trim(),
    password: e.DB_WRITE_PASSWORD ?? '',
    // Own setting first, then the shared DB_SSL_CA / DB_SERVER_PUBLIC_KEY (config/dbTransport.js): one key file from the DBA serves every pool.
    sslCaFile: (e.DB_WRITE_SSL_CA || e.DB_SSL_CA || '').trim(),
    serverPublicKeyFile: (e.DB_WRITE_SERVER_PUBLIC_KEY || e.DB_SERVER_PUBLIC_KEY || '').trim(),
  };
  const problems = [];
  if (!cfg.user || !cfg.password) problems.push('DB_WRITE_USER and DB_WRITE_PASSWORD are not set');
  if (cfg.user && FORBIDDEN_USERS.has(cfg.user.toLowerCase())) problems.push(`"${cfg.user}" may not be used for admin writes`);
  if (cfg.user && e.DB_USER && cfg.user === e.DB_USER.trim()) problems.push('the writer must be a different account from the read account (DB_USER)');
  if (!cfg.host || !cfg.database) problems.push('the writer database host and name are not set');
  if (cfg.user && !cfg.sslCaFile && !cfg.serverPublicKeyFile) problems.push('set DB_WRITE_SSL_CA or DB_WRITE_SERVER_PUBLIC_KEY (or the shared DB_SSL_CA / DB_SERVER_PUBLIC_KEY) so the password is never sent over an unverified channel');
  return { ...cfg, problems };
}

/** Pure: SHOW GRANTS lines → reasons the account is unsafe for admin writes ([] when it is fine). */
export function findWriterGrantProblems(lines, database) {
  const problems = [];
  for (const line of lines) {
    const m = /^GRANT (.+?) ON (\S+) TO /i.exec(line);
    if (!m) { if (/^GRANT /i.test(line)) problems.push('has a role or proxy grant'); continue; }
    const privs = m[1].replace(/\([^)]*\)/g, '').toUpperCase(); // drop column lists
    const target = m[2].replace(/`/g, '');
    if (/WITH GRANT OPTION/i.test(line)) problems.push(`can grant privileges (${target})`);
    if (target === '*.*') { if (privs.trim() !== 'USAGE') problems.push(`has server-wide privileges (${privs.trim().slice(0, 60)})`); continue; }
    const [db, table] = target.split('.');
    if (table === '*') { problems.push(`has schema-wide privileges on ${db}`); continue; }
    if (db !== database) { problems.push(`has privileges on another database (${db})`); continue; }
    if (!WRITABLE_TABLES.includes(table)) { problems.push(`has privileges on ${table}`); continue; }
    const bad = FORBIDDEN_PRIVS.filter((p) => new RegExp(`(^|,\\s*)${p}\\s*(,|$)`).test(privs.trim()));
    if (bad.length) problems.push(`has ${bad.join(', ')} on ${table}`);
  }
  return [...new Set(problems)];
}

let pool;
let poolKey;
/** Lazily created writer pool. Same driver options as the read pool (dates as strings, decimals as strings). */
export function getWriterPool(cfg = readWriterConfig()) {
  if (cfg.problems.length) throw Object.assign(new Error(cfg.problems.join('; ')), { code: 'WRITER_NOT_CONFIGURED' });
  const key = `${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}`;
  if (!pool || poolKey !== key) {
    pool = mysql.createPool({
      host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password,
      ...(cfg.sslCaFile ? { ssl: { ca: readFileSync(cfg.sslCaFile, 'utf8'), rejectUnauthorized: true } } : {}),
      ...(cfg.serverPublicKeyFile ? { serverPublicKey: readFileSync(cfg.serverPublicKeyFile, 'utf8') } : {}),
      allowPublicKeyRetrieval: false,
      connectionLimit: 4, waitForConnections: true, dateStrings: true, decimalNumbers: false, supportBigNumbers: true,
      connectTimeout: 10_000, namedPlaceholders: false,
    });
    poolKey = key;
  }
  return pool;
}

/** → [] when the writer may be used, otherwise human-readable reasons. Never throws. */
export async function checkWriter({ cfg = readWriterConfig(), getPool = () => getWriterPool(cfg) } = {}) {
  if (cfg.problems.length) return cfg.problems;
  try {
    const [rows] = await getPool().query('SHOW GRANTS');
    return findWriterGrantProblems(rows.map((r) => Object.values(r)[0]), cfg.database);
  } catch (e) {
    return [`the writer account could not be checked (${e.code ?? 'error'})`];
  }
}

/** Memoised for 60 s so a burst of saves runs SHOW GRANTS once. */
export const createWriterCheck = (opts) => memoizeTtl(() => checkWriter(opts), 60_000);
