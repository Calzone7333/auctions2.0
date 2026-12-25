import { readFileSync } from 'node:fs';

/**
 * How a restricted MySQL account proves its password safely.
 *
 * MySQL 8 creates accounts with `caching_sha2_password` by default. Over plain TCP (and the SSH tunnel looks like
 * plain TCP to MySQL) the first sign-in needs either TLS or the server's RSA public key. mysql2 refuses to fetch that
 * key over the connection itself (it could be swapped by anyone in the path), so without one of these settings the
 * account can't connect at all (PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED). Found by the real-MySQL integration test,
 * 25 Dec 2026. Same rule as the admin writer pool (src/admin/writerDb.js).
 *
 *   <PREFIX>_SSL_CA              path to the CA certificate for a verified TLS connection, or
 *   <PREFIX>_SERVER_PUBLIC_KEY   path to the server's RSA public key (pinned)
 * falling back to the shared DB_SSL_CA / DB_SERVER_PUBLIC_KEY. The DBA provides either file; neither is secret.
 */
const str = (v) => (typeof v === 'string' ? v.trim() : '');

export function readDbTransport(e = process.env, prefix = 'DB') {
  return {
    sslCaFile: str(e[`${prefix}_SSL_CA`]) || str(e.DB_SSL_CA),
    serverPublicKeyFile: str(e[`${prefix}_SERVER_PUBLIC_KEY`]) || str(e.DB_SERVER_PUBLIC_KEY),
  };
}

export const transportConfigured = (t) => Boolean(t?.sslCaFile || t?.serverPublicKeyFile);

/** mysql2 pool options for the transport. Throws (code DB_TRANSPORT_UNREADABLE) if a configured file can't be read. */
export function transportOptions(t = {}) {
  const read = (file) => {
    try { return readFileSync(file, 'utf8'); } catch (e) {
      throw Object.assign(new Error(`Cannot read the database ${file === t.sslCaFile ? 'CA certificate' : 'server public key'} file.`), { code: 'DB_TRANSPORT_UNREADABLE', cause: e });
    }
  };
  return {
    ...(t.sslCaFile ? { ssl: { ca: read(t.sslCaFile), rejectUnauthorized: true } } : {}),
    ...(t.serverPublicKeyFile ? { serverPublicKey: read(t.serverPublicKeyFile) } : {}),
    allowPublicKeyRetrieval: false,
  };
}
