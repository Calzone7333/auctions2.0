import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Sale notices are Premium. /uploads refuses a notice file without a valid signature, and a signature is made only for a
 * caller who has already been allowed (Premium member: GET /auctions/:id/full; admin: the admin auction page). A link
 * copied from there stops working after an hour. Only while PREMIUM_ACCESS_REQUIRED is on.
 */
export const NOTICE_LINK_SECONDS = 60 * 60;
const FILE = /^\/uploads\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})$/i;
const key = () => {
  const secret = String(process.env.JWT_ACCESS_SECRET ?? '').trim();
  return secret.length >= 32 ? createHmac('sha256', secret).update('auctionhub:notice-link').digest() : null;
};
const sign = (k, name, exp) => createHmac('sha256', k).update(`${name}\n${exp}`).digest('hex');

/** Documents and videos are never photos, so they are protected whatever the database says about them. */
export const isDocumentFile = (name) => /\.(pdf|mp4|webm)$/i.test(name);

/** An absolute /uploads URL → the same URL with ?exp&sig. Anything else, or the switch off → unchanged. */
export function signNoticeUrl(url, { required = env.premiumAccessRequired, now = Date.now() } = {}) {
  if (!required || !url) return url;
  let u; let name;
  try { u = new URL(url); name = FILE.exec(decodeURIComponent(u.pathname))?.[1]; } catch { return url; }
  const k = key();
  if (!name || !k) return url;
  const exp = Math.floor(now / 1000) + NOTICE_LINK_SECONDS;
  u.searchParams.set('exp', String(exp));
  u.searchParams.set('sig', sign(k, name, exp));
  return u.toString();
}

/** Auction detail → the same with its notice links signed. Call it ONLY after the caller has been authorised. */
export const withSignedNotices = (detail, opts) => ({ ...detail, documents: (detail.documents ?? []).map((d) => ({ ...d, url: signNoticeUrl(d.url, opts) })) });

/** Is this request for a notice file properly signed and still in time? */
export function noticeLinkValid(name, { exp, sig } = {}, now = Date.now()) {
  const k = key();
  if (!k || typeof exp !== 'string' || !/^\d{1,12}$/.test(exp) || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Number(exp) * 1000 < now) return false;
  return timingSafeEqual(Buffer.from(sign(k, name, Number(exp))), Buffer.from(sig));
}
