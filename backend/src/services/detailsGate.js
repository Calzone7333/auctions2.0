import { env } from '../config/env.js';
import { readAuthConfig } from '../auth/auth.config.js';
import { getAuthPool } from '../auth/authDb.js';
import { checkSessionPrerequisites } from '../auth/prerequisites.js';
import { memoizeTtl } from '../utils/cache.js';

/**
 * Whether GET /auctions/:id answers signed-out callers with a preview.
 * Active only when the owner has switched it on (DETAILS_LOGIN_GATE=true) AND sign-in actually works
 * (every session prerequisite passes). Otherwise visitors could never unlock the details, so it stays off.
 * If the prerequisite check itself fails, the gate stays off (same answer as "sign-in unavailable").
 */
export function createDetailsGate({ enabled = env.detailsLoginGate, checkPrerequisites, ttlMs = 30_000 } = {}) {
  const check = checkPrerequisites ?? (() => checkSessionPrerequisites({ cfg: readAuthConfig(), getPool: getAuthPool }));
  const passes = memoizeTtl(() => check().then((missing) => missing.length === 0).catch(() => false), ttlMs);
  return async function isActive() {
    return enabled ? passes() : false;
  };
}
