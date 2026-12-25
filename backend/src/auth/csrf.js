import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { ok } from '../utils/response.js';

export const CSRF_COOKIE = 'ah_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/**
 * Double-submit CSRF protection for cookie-based auth routes (auth-architecture.md §6.2).
 * The cookie is readable by our own page (not HttpOnly) so it can echo it in X-CSRF-Token;
 * another site can neither read the cookie nor set the header.
 */
export function issueCsrf(req, res) {
  const existing = req.cookies?.[CSRF_COOKIE];
  const token = existing && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : randomBytes(32).toString('base64url');
  res.cookie(CSRF_COOKIE, token, { httpOnly: false, secure: true, sameSite: 'strict', path: '/', maxAge: 2 * 60 * 60 * 1000 });
  res.set('Cache-Control', 'no-store');
  ok(res, { csrfToken: token });
}

const same = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Requires a matching cookie + header, and an allowed Origin when the browser sends one. */
export const requireCsrf = (allowedOrigins) => (req, _res, next) => {
  const origin = req.get('origin');
  if (origin && !allowedOrigins.includes(origin)) {
    return next(ApiError.forbidden('This request came from a site that is not allowed.', 'ORIGIN_NOT_ALLOWED'));
  }
  const cookie = req.cookies?.[CSRF_COOKIE];
  const header = req.get(CSRF_HEADER);
  if (!cookie || !header || !same(cookie, header)) {
    return next(ApiError.forbidden('Your session check failed. Refresh the page and try again.', 'CSRF_INVALID'));
  }
  next();
};
