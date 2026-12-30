// All database settings come from environment variables; nothing is hard-coded or defaulted.
import { readDbTransport } from './dbTransport.js';

const REQUIRED_DB_VARS = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];

const bool = (v, dflt) => (v === undefined || v === '' ? dflt : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  isProduction: process.env.NODE_ENV === 'production', // alias used by middleware/errorHandler.js
  port: Number(process.env.PORT ?? 5000),
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  trustProxy: bool(process.env.TRUST_PROXY, false),

  // Public base URL that serves the database's relative `/uploads/...` paths. Unset = images/documents hidden.
  mediaBaseUrl: (process.env.MEDIA_BASE_URL ?? '').replace(/\/+$/, ''),
  // Folder holding those /uploads files on this server. Set = served read-only at /uploads (media/uploads.js).
  uploadsDir: (process.env.UPLOADS_DIR ?? '').trim(),
  // An image file reused on at least this many listings is treated as a generic placeholder.
  placeholderImageMinShares: Number(process.env.PLACEHOLDER_IMAGE_MIN_SHARES ?? 5),
  // Decision D4: free-text bank contact details are shown publicly only when explicitly allowed.
  showBankContactDetails: bool(process.env.SHOW_BANK_CONTACT_DETAILS, false),
  // Login-gated details: signed-out visitors get a preview of GET /auctions/:id. Takes effect only when this is
  // true AND every sign-in prerequisite passes (see services/detailsGate.js). Default off.
  detailsLoginGate: bool(process.env.DETAILS_LOGIN_GATE, false),

  // Premium only: full auction details, sale notices and past auction information (owner's decision 29 Dec 2026).
  // Basic listings stay free. ON unless the setting is exactly "false", so a missing or mistyped setting never opens them.
  premiumAccessRequired: String(process.env.PREMIUM_ACCESS_REQUIRED ?? '').trim().toLowerCase() !== 'false',

  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT ?? 10),
    // Every connection runs `SET SESSION TRANSACTION READ ONLY` unless explicitly disabled.
    readOnly: bool(process.env.DB_READ_ONLY, true),
    // Refuse to serve data through an account with server-wide / schema-altering privileges.
    allowPrivilegedUser: bool(process.env.DB_ALLOW_PRIVILEGED_USER, false),
    // Optional for the read pool: DB_SSL_CA or DB_SERVER_PUBLIC_KEY (needed once DB_USER is a new caching_sha2 account).
    transport: readDbTransport(process.env, 'DB'),
  },
};

/** Throws if DB settings are missing or invalid. Reports variable NAMES only, never values. */
export function assertDbEnv() {
  const missing = REQUIRED_DB_VARS.filter((k) => process.env[k] === undefined || process.env[k] === '');
  if (missing.length) {
    throw new Error(`Missing database environment variables: ${missing.join(', ')}. Copy backend/.env.example to backend/.env and fill them in.`);
  }
  if (!Number.isInteger(env.db.port) || env.db.port < 1 || env.db.port > 65535) {
    throw new Error('DB_PORT must be a whole number between 1 and 65535.');
  }
}

/** Safe-to-log description of the DB target. The password is never included. */
export const describeDbTarget = () => `${env.db.user}@${env.db.host}:${env.db.port}/${env.db.database}`;
