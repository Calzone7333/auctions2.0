import mysql from 'mysql2/promise';
import { env, assertDbEnv, describeDbTarget } from './env.js';
import { findPrivilegeProblems } from './dbPrivileges.js';
import { transportOptions, transportConfigured } from './dbTransport.js';
import { ApiError } from '../utils/ApiError.js';

let pool;
let accountCheck; // Promise<string[]> of privilege problems, resolved once per process

/** Lazily created shared connection pool. */
export function getPool() {
  if (!pool) {
    try {
      assertDbEnv();
    } catch (e) {
      throw Object.assign(new ApiError(503, `Database is not configured: ${e.message}`), { code: 'DB_NOT_CONFIGURED' });
    }
    const { readOnly, allowPrivilegedUser, transport, ...conn } = env.db;
    pool = mysql.createPool({
      ...conn,
      // Optional TLS / pinned server key (DB_SSL_CA, DB_SERVER_PUBLIC_KEY). Without them, behaviour is exactly as before.
      ...(transportConfigured(transport) ? transportOptions(transport) : {}),
      waitForConnections: true,
      // DATETIME values are returned as plain strings; they are Indian local time and are
      // converted explicitly in utils/auctionMapper.js (never re-interpreted by the driver).
      dateStrings: true,
      decimalNumbers: false,
      supportBigNumbers: true,
      bigNumberStrings: false,
      connectTimeout: 10_000,
    });
    if (readOnly) {
      // Runs before any other command on each new physical connection: MySQL then rejects
      // every INSERT/UPDATE/DELETE/DDL on that session with ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION.
      pool.on('connection', (c) => {
        c.query('SET SESSION TRANSACTION READ ONLY', (err) => {
          if (err) console.error(`Could not set read-only session: ${err.code}`);
        });
      });
    }
  }
  return pool;
}

/** Checks the connected account's grants once. Read-only (`SHOW GRANTS`). */
export function checkAccount() {
  if (!accountCheck) {
    accountCheck = getPool()
      .query('SHOW GRANTS FOR CURRENT_USER()')
      .then(([rows]) => findPrivilegeProblems(rows.map((r) => Object.values(r)[0])))
      .catch((e) => {
        accountCheck = undefined; // retry on next request (e.g. tunnel was down)
        throw e;
      });
  }
  return accountCheck;
}

async function ensureSafeAccount() {
  const problems = await checkAccount();
  if (problems.length && !env.db.allowPrivilegedUser) {
    throw Object.assign(
      new ApiError(503, 'Database account is too privileged for this application. Configure the restricted AuctionHub MySQL user (see backend/docs/db-permissions.md).'),
      { code: 'DB_ACCOUNT_TOO_PRIVILEGED' },
    );
  }
}

/**
 * Run a parameterised query with positional `?` placeholders.
 * Values are escaped by the driver; arrays expand for `IN (?)`. Never concatenate user input.
 */
export async function query(sql, params = []) {
  await ensureSafeAccount();
  const [rows] = await getPool().query(sql, params);
  return rows;
}

export async function pingDb() {
  const conn = await getPool().getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
  const problems = await checkAccount();
  return { readOnly: env.db.readOnly, privilegeProblems: problems, blocked: problems.length > 0 && !env.db.allowPrivilegedUser };
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = undefined;
  accountCheck = undefined;
}

export { describeDbTarget };
