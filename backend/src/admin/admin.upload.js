/**
 * Admin file uploads: auction photos and sale-notice documents (POST /api/admin/uploads/:kind).
 *
 * Where files go: ADMIN_UPLOADS_DIR, a folder of this application's own. It must exist, be writable, and must NOT be
 * UPLOADS_DIR (or inside it, or contain it): UPLOADS_DIR holds the previous site's files, which this application
 * never writes, renames or deletes. Unset → every upload answers 503 ADMIN_UPLOADS_NOT_CONFIGURED and nothing is
 * written anywhere. app.js serves the folder read-only at /uploads next to UPLOADS_DIR, with the same rules
 * (media/uploads.js), so a stored link is the usual "/uploads/<name>".
 *
 * What is accepted:
 *   – images: JPEG, PNG, WebP, AVIF, GIF, at most 5 MB.  notices: PDF, JPEG, PNG, WebP, at most 15 MB.
 *   – The type is read from the file's first bytes, never from its name; the Content-Type header must agree.
 *     SVG, HTML, Office files and anything else are refused (415).
 *   – PDFs must be complete (%PDF- … %%EOF) and must not carry scripts, launch actions or embedded files.
 *   – Compressed request bodies (Content-Encoding) are refused, so the size limit is the size on disk.
 *   – The stored name is a new random UUID plus the detected extension; the client's file name is never used.
 *     The file is written under a hidden temporary name, then renamed, so a half-written file is never served.
 *
 * Who may upload: the same chain as every other admin change (admin.routes.js writeRouter): signed-in ADMIN or
 * SUPER_ADMIN, CSRF + Origin, ADMIN_WRITES_APPROVED, the restricted writer account, the write rate limit.
 * An upload only stores a file; it is linked to an auction by the usual Add/Edit calls. Nothing is ever deleted.
 */
import express from 'express';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../utils/ApiError.js';

const MB = 1024 * 1024;
export const UPLOAD_RULES = Object.freeze({
  images: { types: ['jpg', 'png', 'webp', 'avif', 'gif'], maxBytes: 5 * MB, label: 'photo' },
  notices: { types: ['pdf', 'jpg', 'png', 'webp'], maxBytes: 15 * MB, label: 'sale notice' },
});
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', pdf: 'application/pdf' };
const DECLARED = new Set([...Object.values(MIME), 'image/jpg', 'image/pjpeg']);
const normalMime = (m) => ({ 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg' }[m] ?? m);

/** The file's real type from its first bytes → 'jpg' | 'png' | 'webp' | 'avif' | 'gif' | 'pdf' | null. */
export function detectType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const ascii = (a, b) => buf.toString('latin1', a, b);
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'avif';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'gif';
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  return null;
}

/** Why a PDF is refused, or null. Active content is matched by name; PDFs that hide it in compressed streams still
 * open under the /uploads file policy (no scripts, no connections), which is the second line of defence. */
export function pdfProblem(buf) {
  if (!buf.subarray(Math.max(0, buf.length - 1024)).toString('latin1').includes('%%EOF')) return 'The PDF looks incomplete (no end marker). Save it again and retry.';
  if (/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)\b/.test(buf.toString('latin1'))) return 'The PDF contains scripts, actions or attached files, which are not accepted. Print it to a plain PDF and retry.';
  return null;
}

const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** Reads ADMIN_UPLOADS_DIR / UPLOADS_DIR. Nothing here touches the disk. */
export function readUploadConfig(e = process.env) {
  return { dir: String(e.ADMIN_UPLOADS_DIR ?? '').trim(), legacyDir: String(e.UPLOADS_DIR ?? '').trim() };
}

/**
 * The upload folder. problems() → [] when it is usable, otherwise plain reasons (shown to admins as one 503 message,
 * and in /session features). save() writes one file and returns its public link.
 */
export function createUploadStore({ dir, legacyDir, newName = randomUUID } = {}) {
  async function problems() {
    if (!dir) return ['ADMIN_UPLOADS_DIR is not set'];
    if (!path.isAbsolute(dir)) return ['ADMIN_UPLOADS_DIR must be an absolute path'];
    let real;
    try {
      real = await realpath(dir);
      if (!(await stat(real)).isDirectory()) return ['ADMIN_UPLOADS_DIR is not a folder'];
      await access(real, constants.W_OK);
    } catch { return ['ADMIN_UPLOADS_DIR does not exist or is not writable by this process']; }
    if (legacyDir) {
      let legacy = null;
      try { legacy = await realpath(legacyDir); } catch { legacy = path.resolve(legacyDir); }
      if (inside(real, legacy) || inside(legacy, real)) return ['ADMIN_UPLOADS_DIR must be a separate folder from UPLOADS_DIR (the previous site\'s files are never written)'];
    }
    return [];
  }

  async function save(type, buf) {
    const root = await realpath(dir);
    await mkdir(root, { recursive: true });
    const name = `${newName()}.${type}`;
    const tmp = path.join(root, `.part-${newName()}`);
    await writeFile(tmp, buf, { flag: 'wx', mode: 0o644 });
    try {
      // Never replace an existing file: a name clash (practically impossible with UUIDs) is an error, not an overwrite.
      try { await stat(path.join(root, name)); throw new Error('upload name already exists'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      await rename(tmp, path.join(root, name));
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    return { name, url: `/uploads/${name}` };
  }

  return { problems, save };
}

/**
 * Route handlers for POST /uploads/:kind (mounted inside writeRouter, after every access check).
 * The body is read only here, so nothing is buffered for a request that fails sign-in, CSRF or approval.
 */
export function createUploadHandlers({ store, audit = () => {}, now = () => new Date().toISOString() }) {
  const parsers = Object.fromEntries(Object.entries(UPLOAD_RULES).map(([kind, r]) => [kind, express.raw({
    type: (req) => DECLARED.has(String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()),
    limit: r.maxBytes, inflate: false,
  })]));

  const ready = async (_req, _res, next) => {
    const p = await store.problems().catch(() => ['the upload folder could not be checked']);
    if (p.length) return next(ApiError.unavailable(`File uploads are not set up on this server (${p[0]}). Nothing was saved.`, 'ADMIN_UPLOADS_NOT_CONFIGURED'));
    return next();
  };

  const body = (req, res, next) => {
    const kind = req.valid.params.kind;
    if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') {
      return next(new ApiError(415, 'Send the file uncompressed.', undefined, 'UPLOAD_ENCODING_UNSUPPORTED'));
    }
    return parsers[kind](req, res, (err) => {
      if (err?.type === 'entity.too.large') {
        return next(new ApiError(413, `That ${UPLOAD_RULES[kind].label} is larger than ${UPLOAD_RULES[kind].maxBytes / MB} MB.`, undefined, 'UPLOAD_TOO_LARGE'));
      }
      return next(err);
    });
  };

  const handle = async (req, res, next) => {
    try {
      const { kind } = req.valid.params;
      const rule = UPLOAD_RULES[kind];
      const declared = normalMime(String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase());
      const allowed = rule.types.map((t) => t.toUpperCase().replace('JPG', 'JPEG')).join(', ');
      if (!Buffer.isBuffer(req.body) || !DECLARED.has(declared)) {
        throw new ApiError(415, `Upload a ${rule.label} as ${allowed}.`, undefined, 'UPLOAD_TYPE_NOT_ALLOWED');
      }
      if (req.body.length === 0) throw new ApiError(400, 'The file is empty.', undefined, 'UPLOAD_EMPTY');
      const type = detectType(req.body);
      if (!type || !rule.types.includes(type)) throw new ApiError(415, `That file is not a ${allowed} file. Upload a ${rule.label} as ${allowed}.`, undefined, 'UPLOAD_TYPE_NOT_ALLOWED');
      if (MIME[type] !== declared) throw new ApiError(415, 'The file’s contents don’t match its type. Check the file and retry.', undefined, 'UPLOAD_TYPE_MISMATCH');
      if (type === 'pdf') {
        const why = pdfProblem(req.body);
        if (why) throw new ApiError(422, why, undefined, 'UPLOAD_PDF_REFUSED');
      }
      const saved = await store.save(type, req.body);
      // Field names only, as for every audit entry: the stored name is the record key, never the client's file name.
      await audit({ at: now(), adminId: req.admin.id, role: req.admin.role, action: `uploads.${kind}.add`, table: 'files', key: saved.name, fields: ['type', 'size'] });
      res.status(201).json({ success: true, data: { url: saved.url, name: saved.name, type: MIME[type], size: req.body.length, kind } });
    } catch (err) { next(err); }
  };

  return [ready, body, handle];
}
