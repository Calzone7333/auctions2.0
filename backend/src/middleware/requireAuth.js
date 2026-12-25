import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Bearer access token → req.user. The user is reloaded from the database on every request,
 * so a blocked account or a revoked session stops working straight away.
 * `sessions` is the session service (createDefaultSessionService or a test double).
 */
export const requireAuth = (sessions) => asyncHandler(async (req, _res, next) => {
  const m = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(req.get('authorization') ?? '');
  if (!m) throw ApiError.unauthorized('Please sign in to continue.', 'UNAUTHORIZED');
  req.user = await sessions.authenticate(m[1]);
  next();
});
