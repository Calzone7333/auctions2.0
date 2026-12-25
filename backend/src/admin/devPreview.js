/**
 * DEVELOPMENT-ONLY admin preview: /api/admin/dev/* serves the panel's read-only data WITHOUT admin sign-in, so the
 * dashboard can be built against the real database before admin accounts exist. It is NOT a way around sign-in:
 *
 *   - It exists only when ADMIN_DEV_PREVIEW=true AND NODE_ENV is exactly "development" AND TRUST_PROXY is off.
 *     Otherwise the /dev router isn't mounted at all, and /api/admin/dev/* goes through the normal admin
 *     chain (requireAdminSession → 401) like any other admin path.
 *   - Every request must reach this process over a loopback socket, with a localhost Host header, no proxy
 *     headers (Forwarded, X-Forwarded-*, X-Real-IP, Via) and, if the browser sends Origin, a localhost origin.
 *     Anything else → 403 ADMIN_DEV_PREVIEW_REFUSED.
 *   - GET/HEAD only. The data comes from the app's READ ONLY pool (config/db.js). Nothing is ever written,
 *     auctionhub_admins is never touched, and the user directory (names, emails, phones) stays off.
 *
 * The production sign-in (/api/admin/auth, requireAdminSession) and every other /api/admin/* route are unchanged.
 */
import { ApiError } from '../utils/ApiError.js';

const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());

export function readDevPreviewConfig(e = process.env) {
  const requested = bool(e.ADMIN_DEV_PREVIEW);
  const refused = [];
  if (requested) {
    if (e.NODE_ENV !== 'development') refused.push('NODE_ENV is not exactly "development"');
    if (bool(e.TRUST_PROXY)) refused.push('TRUST_PROXY is on, which means the server runs behind a proxy');
  }
  return { requested, enabled: requested && refused.length === 0, refused };
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'via'];

/** Why a request may not use the preview, or null when it may. `remoteAddress` is injectable for tests. */
export function devPreviewRefusal(req, remoteAddress = req.socket?.remoteAddress) {
  if (!LOOPBACK.has(remoteAddress)) return 'not a loopback connection';
  if (!LOCAL_HOST.test(req.headers.host ?? '')) return 'Host is not localhost';
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return 'request came through a proxy';
  if (req.headers.origin !== undefined && !LOCAL_ORIGIN.test(req.headers.origin)) return 'Origin is not localhost';
  return null;
}

export const devPreviewGuard = ({ remoteAddress } = {}) => (req, _res, next) => {
  const why = devPreviewRefusal(req, remoteAddress ? remoteAddress(req) : undefined);
  if (why) return next(ApiError.forbidden('The development preview only answers requests made on this computer.', 'ADMIN_DEV_PREVIEW_REFUSED'));
  return next();
};

/** What GET /api/admin/dev/session returns: a read-only viewer that is not an account and has no id. */
export const DEV_PREVIEW_SESSION = Object.freeze({
  admin: { id: null, email: null, fullName: 'Development preview', role: 'VIEWER' },
  permissions: ['admin:read'],
  features: { devPreview: true, userDirectory: false, notifications: false, writes: false },
});
