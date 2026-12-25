import mysql from 'mysql2/promise';
import { readAuthConfig } from './auth.config.js';
import { transportOptions } from '../config/dbTransport.js';

let pool;

/**
 * Pool for AUTH writes, using the restricted AUTH_DB_USER only.
 * - Never falls back to DB_USER (the read pool account).
 * - Refuses forbidden accounts such as `hado`, whatever the configuration says.
 * Created lazily, and only by code paths that passed the registration prerequisites
 * (or by the prerequisite check itself, which runs read-only statements).
 */
export function getAuthPool(cfg = readAuthConfig()) {
  const { db, forbiddenDbUsers } = cfg;
  if (!db.user || !db.password) {
    throw Object.assign(new Error('AUTH_DB_USER / AUTH_DB_PASSWORD are not configured.'), { code: 'AUTH_DB_USER_NOT_CONFIGURED' });
  }
  if (forbiddenDbUsers.includes(db.user.toLowerCase())) {
    throw Object.assign(new Error('The configured auth database account is not allowed for application writes.'), { code: 'AUTH_DB_USER_FORBIDDEN' });
  }
  if (!pool) {
    pool = mysql.createPool({
      host: db.host,
      port: db.port,
      database: db.database,
      user: db.user,
      password: db.password,
      connectionLimit: db.connectionLimit,
      waitForConnections: true,
      dateStrings: true,
      connectTimeout: 10_000,
      ...transportOptions(db.transport), // TLS or pinned key; the server key is never fetched over the connection
    });
  }
  return pool;
}

export async function closeAuthDb() {
  if (pool) await pool.end();
  pool = undefined;
}
