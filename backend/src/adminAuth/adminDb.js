import mysql from 'mysql2/promise';
import { readAdminAuthConfig } from './adminAuth.config.js';
import { transportOptions } from '../config/dbTransport.js';

let pool;

/**
 * Pool for the admin sign-in, using ADMIN_DB_USER only (grants: SELECT, INSERT, UPDATE on auctionhub_admins).
 * Never falls back to another account, and refuses hado/root/the read account/the public auth account.
 * Created lazily: only the prerequisite check (read-only statements) and code that passed it use it.
 */
export function getAdminPool(cfg = readAdminAuthConfig()) {
  const { db, forbiddenDbUsers } = cfg;
  if (!db.user || !db.password) {
    throw Object.assign(new Error('ADMIN_DB_USER / ADMIN_DB_PASSWORD are not configured.'), { code: 'ADMIN_DB_USER_NOT_CONFIGURED' });
  }
  if (forbiddenDbUsers.includes(db.user.toLowerCase())) {
    throw Object.assign(new Error('The configured admin database account is not allowed.'), { code: 'ADMIN_DB_USER_FORBIDDEN' });
  }
  pool ??= mysql.createPool({
    host: db.host, port: db.port, database: db.database, user: db.user, password: db.password,
    connectionLimit: db.connectionLimit, waitForConnections: true, dateStrings: true, connectTimeout: 10_000, timezone: 'Z',
    ...transportOptions(db.transport), // TLS or pinned key; the server key is never fetched over the connection
  });
  return pool;
}

export async function closeAdminDb() {
  if (pool) await pool.end();
  pool = undefined;
}
