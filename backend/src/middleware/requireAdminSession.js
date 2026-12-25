import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { ADMIN_COOKIE } from '../adminAuth/adminAuth.config.js';

/** Cookie for the admin session token: never readable by page scripts, sent only to /api/admin/*. */
export const adminCookieOptions = (maxAgeMs) => ({
  httpOnly: true, secure: true, sameSite: 'strict', path: '/api/admin', ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
});

/**
 * Admin Panel guard (independent of the public site's requireAuth / users table).
 * Reads the `ah_admin` HttpOnly cookie, verifies it and reloads the admin from auctionhub_admins on every request
 * → req.admin = { id, email, fullName, role, … }. Needs cookie-parser before it.
 *
 *   401 ADMIN_SESSION_REQUIRED / ADMIN_SESSION_EXPIRED · 403 ADMIN_DISABLED / ADMIN_PASSWORD_CHANGE_REQUIRED
 *   423 ADMIN_LOCKED · 503 ADMIN_AUTH_UNAVAILABLE
 *
 * allowPasswordChange: true only for /session, /logout and /change-password, so an account provisioned with a
 * temporary password can do nothing else until it sets its own.
 */
export const requireAdminSession = (service, { allowPasswordChange = false } = {}) => asyncHandler(async (req, res, next) => {
  const token = req.cookies?.[ADMIN_COOKIE];
  if (!token || token.length > 4096 || !/^[A-Za-z0-9._-]+$/.test(token)) {
    throw ApiError.unauthorized('Please sign in to the admin panel.', 'ADMIN_SESSION_REQUIRED');
  }
  let result;
  try {
    result = await service.authenticate(token);
  } catch (e) {
    if (e.status === 401) res.clearCookie(ADMIN_COOKIE, adminCookieOptions());
    throw e;
  }
  if (result.renewed) res.cookie(ADMIN_COOKIE, result.renewed.token, adminCookieOptions(result.renewed.maxAgeMs));
  if (result.mustChangePassword && !allowPasswordChange) {
    throw ApiError.forbidden('Set a new password before using the admin panel.', 'ADMIN_PASSWORD_CHANGE_REQUIRED');
  }
  req.admin = result.admin;
  req.adminSession = { mustChangePassword: result.mustChangePassword, ...(result.renewed ?? result.session) };
  next();
});
