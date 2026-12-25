import { env } from '../config/env.js';

// Connection-level MySQL / network failures: the database (or the SSH tunnel) is unreachable.
const DB_DOWN_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR', 'ER_CON_COUNT_ERROR', 'ER_BAD_DB_ERROR', 'DB_ENV_MISSING', 'DB_ENV_INVALID',
]);

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  // Malformed JSON body from express.json()
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, code: 'INVALID_JSON', message: 'Request body is not valid JSON.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' });
  }

  if (DB_DOWN_CODES.has(err.code)) {
    // Log the code only; driver messages can include host/user names.
    console.error(`[db] ${req.method} ${req.path} → ${err.code}`);
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'This service is temporarily unavailable. Please try again shortly.',
    });
  }

  const status = err.status ?? 500;
  if (status >= 500 && status !== 503) {
    // Stack for developers; never request bodies, headers or cookies.
    console.error(`[error] ${req.method} ${req.path}`, env.isProd ? err.message : err);
  }
  res.status(status).json({
    success: false,
    ...(err.code && status < 500 ? { code: err.code } : {}),
    ...(err.code && status === 503 ? { code: err.code } : {}),
    message: status >= 500 && status !== 503 && env.isProd ? 'Internal server error' : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}
