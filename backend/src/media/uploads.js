import express from 'express';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { noticeIndex } from './noticeIndex.js';
import { isDocumentFile, noticeLinkValid } from './signedUploads.js';

/**
 * Read-only file server for the listing photos and notice documents the database links as /uploads/<name>.
 * The files were written by the previous site; this app never writes, renames or deletes them.
 *
 * Enabled only when UPLOADS_DIR names an existing folder (see app.js). Apache already proxies /uploads to
 * this backend, so with MEDIA_BASE_URL=https://<site> the links resolve on the site itself.
 *   – GET/HEAD only; other methods → 405.
 *   – The decoded request must be one plain file name (letters, digits, . _ -) with an image/PDF/video
 *     extension. No sub-folders, dotfiles, "..", backslashes or encoded separators.
 *   – The file's real path (symlinks resolved) must lie inside the real UPLOADS_DIR, and be a regular file.
 *   – While Premium is required (PREMIUM_ACCESS_REQUIRED), a sale notice, picture or document, needs a signed link; a
 *     picture the database doesn't know is not served; if the database can't answer, pictures wait (503).
 *   – `?download=1` offers the file as a download.
 *   – Anything else is the app's JSON 404. No directory listings, redirects or index files.
 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(jpe?g|png|webp|avif|gif|pdf|mp4|webm)$/i;
// For the files themselves: no scripts, no connections; images, video and the browser's PDF viewer allowed
// (the app-wide policy has object-src 'none', which can stop built-in PDF viewers from showing notices).
const FILE_CSP = "default-src 'none'; img-src 'self'; media-src 'self'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'";

export function uploadsRouter(dir, { noticesSigned = env.premiumAccessRequired, classify = noticeIndex.classify } = {}) {
  const router = express.Router();
  const rootReal = realpath(dir); // resolved once; a rejected promise just means every request 404s

  router.use(async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.set('Allow', 'GET, HEAD');
      return res.status(405).json({ success: false, code: 'METHOD_NOT_ALLOWED', message: 'Uploads are read-only.' });
    }
    let name;
    try { name = decodeURIComponent(req.path.slice(1)); } catch { return next('router'); }
    if (!NAME.test(name) || name.includes('..')) return next('router');
    const refuse = (status, code, message) => res.status(status).set('Cache-Control', 'no-store').json({ success: false, code, message });
    let signed = false;
    try {
      const root = await rootReal;
      const real = await realpath(path.join(root, name));
      if (path.dirname(real) !== root || !(await stat(real)).isFile()) return next('router');
      if (noticesSigned && !noticeLinkValid(name, req.query)) {
        // Both names: the one asked for and the one on disk (a link inside the folder, or other capitals on Windows).
        const names = [name, path.basename(real)];
        let kinds;
        try { kinds = names.some(isDocumentFile) ? ['notice'] : await Promise.all(names.map((n) => classify(n))); } catch {
          return refuse(503, 'MEDIA_UNAVAILABLE', 'Pictures are not available right now. Please try again shortly.');
        }
        if (kinds.includes('notice')) return req.query.sig ? refuse(403, 'NOTICE_LINK_EXPIRED', 'This sale notice link has expired. Open the auction page again to view the notice.') : refuse(403, 'NOTICE_LINK_REQUIRED', 'Sale notices are part of Premium. Open the auction page to view this notice.');
        if (!kinds.includes('photo')) return next('router');
      } else signed = noticesSigned;
      // Pages on another origin (e.g. the local dev site) may show these images; helmet's default is same-origin.
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      res.set('Content-Security-Policy', FILE_CSP);
      if (req.query.download === '1') res.attachment(name);
      // UUID file names never change content, so browsers may cache them.
      return res.sendFile(path.basename(real), { root, ...(signed ? { cacheControl: false } : { maxAge: '7d' }), dotfiles: 'deny', headers: { 'X-Content-Type-Options': 'nosniff', ...(signed ? { 'Cache-Control': 'private, no-store' } : {}) } }, (err) => {
        if (err && !res.headersSent) next('router');
      });
    } catch {
      return next('router'); // missing file, unreadable folder, broken symlink → JSON 404
    }
  });
  return router;
}
