/**
 * Add and Edit for auctions, their images and notices, and blogs (docs/admin-add-edit-plan.md).
 * No delete exists here or anywhere else in the admin API.
 *
 * Each change: one transaction on the WRITER pool → after commit, clear the in-process caches (public filters/stats,
 * admin dashboard figures) so the public site and the panel show it on the next load → one audit entry.
 * Bodies arrive already validated by admin.write.schemas.js; the cross-field rules below need the stored record too.
 */
import { createHash, randomInt } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { AUCTION_COLUMNS, BLOG_COLUMNS, MEDIA, inTransaction, writeRepository } from './admin.write.repository.js';
import { bitOn } from './admin.service.js';

const IST_MS = 330 * 60_000;
/** Indian local "YYYY-MM-DD HH:MM:SS.ffffff", the format of every DATETIME(6) the other application writes. */
export const nowIstMicro = (d = new Date()) => `${new Date(d.getTime() + IST_MS).toISOString().slice(0, 23).replace('T', ' ')}000`;

const ACCESS_ERRORS = new Set(['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION', 'ECONNREFUSED', 'ETIMEDOUT',
  'PROTOCOL_CONNECTION_LOST', 'WRITER_NOT_CONFIGURED']);
// Rejected values (should be caught by validation first) → 400; lock contention → 503, safe to retry; nothing is half-saved.
const VALUE_ERRORS = new Set(['ER_TRUNCATED_WRONG_VALUE', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', 'ER_WARN_DATA_OUT_OF_RANGE',
  'ER_BAD_NULL_ERROR', 'ER_DATA_OUT_OF_RANGE', 'WARN_DATA_TRUNCATED', 'ER_INVALID_JSON_TEXT']);
const BUSY_ERRORS = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ADMIN_LOCK_TIMEOUT']);
const writerError = (e) => {
  if (ACCESS_ERRORS.has(e?.code)) {
    return ApiError.unavailable('The database did not accept the change. Nothing was saved. The writer account may be missing or restricted.', 'ADMIN_WRITER_UNAVAILABLE');
  }
  if (e?.code === 'ER_DATA_TOO_LONG') return ApiError.badRequest('A value is too long for the database.');
  if (VALUE_ERRORS.has(e?.code)) return ApiError.badRequest('The database refused a value. Nothing was saved. Check the fields and try again.');
  if (BUSY_ERRORS.has(e?.code)) {
    return ApiError.unavailable('The database was busy. Nothing was saved. Please try again in a moment.', 'ADMIN_WRITE_BUSY');
  }
  if (e?.code === 'ER_DUP_ENTRY') return ApiError.conflict('This record already exists in the database. Nothing was saved.', 'ADMIN_DUPLICATE');
  if (e?.code === 'ER_NO_REFERENCED_ROW_2' || e?.code === 'ER_NO_REFERENCED_ROW') {
    return ApiError.notFound('That auction no longer exists. Nothing was saved.', 'ADMIN_AUCTION_NOT_FOUND');
  }
  return e;
};

// ---------------- shaping ----------------
const day = (v) => (v ? String(v).slice(0, 10) : null);
const minute = (v) => (v ? String(v).slice(0, 16).replace(' ', 'T') : null);
const ist19 = (v) => (v ? String(v).slice(0, 19) : null);
const CAMEL_OF = Object.fromEntries(Object.entries(AUCTION_COLUMNS).map(([k, c]) => [c, k]));
const DATE_FIELDS = new Set(['auctionDate', 'auctionEndDate', 'emdLastDate', 'inspectionDate']);
const MONEY_FIELDS = new Set(['reservePrice', 'emdAmount', 'bidIncrement']);

/** Stored auction → editor record. Raw values (no cleaning), so Edit shows and compares exactly what is stored. */
export function toAuctionRecord({ row, images, notices }) {
  const values = {};
  for (const [field, column] of Object.entries(AUCTION_COLUMNS)) {
    const v = row[column];
    values[field] = field === 'listed' ? bitOn(v) : DATE_FIELDS.has(field) ? minute(v) : v ?? null;
  }
  return {
    id: Number(row.id), propertyId: row.property_id, version: row.updated_at ?? null,
    createdAt: ist19(row.created_at), updatedAt: ist19(row.updated_at), values, images, notices,
  };
}

const blogEditable = (row) => ({
  title: row.title ?? null, content: row.content ?? null, is_featured: bitOn(row.is_featured) ? 1 : 0, author: row.author ?? null,
  category: row.category ?? null, excerpt: row.excerpt ?? null, image_url: row.image_url ?? null, read_time: row.read_time ?? null,
});
/** blogs has no updated_at: the version is a hash of every editable value as stored. */
export const blogVersion = (row) => createHash('sha256').update(JSON.stringify(blogEditable(row))).digest('hex');
export function toBlogRecord(row) {
  return {
    id: Number(row.id), version: blogVersion(row), createdAt: ist19(row.created_at), readTime: row.read_time ?? null,
    values: { title: row.title ?? '', content: row.content ?? '', isFeatured: bitOn(row.is_featured), author: row.author ?? null, category: row.category ?? null, excerpt: row.excerpt ?? null, imageUrl: row.image_url ?? null },
  };
}
export const readTimeOf = (content) => `${Math.max(1, Math.round(String(content ?? '').trim().split(/\s+/).filter(Boolean).length / 200))} min read`;

/** Same value as stored? Dates compare to the minute or second given, money numerically, the rest exactly. */
function same(field, stored, next) {
  if (stored == null || next == null) return stored == null && next == null;
  if (field === 'listed') return bitOn(stored) === next;
  if (MONEY_FIELDS.has(field)) return Number(stored) === Number(next);
  if (DATE_FIELDS.has(field)) return ist19(stored) === ist19(next);
  return String(stored) === String(next);
}

// ---------------- cross-field rules ----------------
const RULES = [
  { fields: ['emdAmount', 'reservePrice'], field: 'emdAmount', ok: (v) => Number(v.emdAmount) <= Number(v.reservePrice), issue: 'EMD can’t be more than the reserve price.' },
  { fields: ['bidIncrement', 'reservePrice'], field: 'bidIncrement', ok: (v) => Number(v.bidIncrement) <= Number(v.reservePrice), issue: 'The bid increment can’t be more than the reserve price.' },
  { fields: ['auctionEndDate', 'auctionDate'], field: 'auctionEndDate', ok: (v) => ist19(v.auctionEndDate) >= ist19(v.auctionDate), issue: 'The end must be on or after the auction start.' },
  { fields: ['emdLastDate', 'auctionDate'], field: 'emdLastDate', ok: (v) => ist19(v.emdLastDate) <= ist19(v.auctionDate), issue: 'The EMD deadline must be on or before the auction date.' },
  { fields: ['inspectionDate', 'auctionDate'], field: 'inspectionDate', ok: (v) => ist19(v.inspectionDate) <= ist19(v.auctionDate), issue: 'The inspection must be on or before the auction date.' },
];
/**
 * Rules apply when adding, or when an edit touches one of the rule's fields, so an unrelated edit to an existing
 * record that already breaks a rule (52 end-before-start rows on 25 Dec 2026) still saves.
 */
export function auctionRuleErrors(values, changed, { creating, now }) {
  const details = [];
  for (const r of RULES) {
    if (!creating && !r.fields.some((f) => changed.includes(f))) continue;
    if (r.fields.some((f) => values[f] == null)) continue;
    if (!r.ok(values)) details.push({ field: r.field, issue: r.issue });
  }
  if (creating && values.auctionDate && day(values.auctionDate) < day(now)) details.push({ field: 'auctionDate', issue: 'The auction date can’t be in the past.' });
  return details;
}

/** 11 random digits, 10000000000–99999999999: the range of AuctionBank's nextLong(10000000000L, 100000000000L). */
export const propertyIdDigits = () => String(randomInt(10_000_000_000, 100_000_000_000));

/**
 * Public property ID, the same rule as AuctionBank (AuctionController.java: create, update, batch-update, batch-insert):
 *   letters = bank name with everything but A–Z/a–z removed, then upper-cased
 *   4+ letters → the first 4 (Canara Bank → CANA) · 1–3 letters → padded with X (SBI → SBIX, UCO → UCOX) · none → PROP
 * then 11 random digits. Only used for NEW auctions: an existing property_id is never regenerated or changed.
 * Uniqueness comes from the UNIQUE index on auctions.property_id; createAuctionCore retries a clash.
 */
export function propertyIdFor(bankName, digits = propertyIdDigits) {
  const letters = String(bankName ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
  const prefix = letters.length >= 4 ? letters.slice(0, 4) : letters ? letters.padEnd(4, 'X') : 'PROP';
  return `${prefix}${digits()}`;
}

/** Inserts tried before a property_id clash (ER_DUP_ENTRY on the UNIQUE index) is given up. */
export const PROPERTY_ID_ATTEMPTS = 5;

/**
 * The one way an auction row is created: manual Add today, bulk import later. Call it inside a writer transaction
 * (createWriteService.createAuction holds the `auctionhub_admin_create_auction` lock around it).
 *   values        column → value, already validated, incl. created_at / updated_at / created_by_email
 *   bankName      the bank as entered, for the property_id prefix
 *   newPropertyId (bankName) => string, defaults to propertyIdFor
 * Refuses an exact duplicate (same bank, title and auction date) with 409 ADMIN_DUPLICATE_AUCTION.
 * `id` comes from AUTO_INCREMENT; property_id is generated here and never taken from the request.
 * → the new auction id
 */
export async function createAuctionCore(conn, { values, bankName, newPropertyId = propertyIdFor }) {
  const existing = await writeRepository.duplicateAuction(conn, { bankName: values.bank_name, title: values.title, auctionDate: values.auction_date });
  if (existing) {
    throw ApiError.conflict(`An auction with the same bank, title and auction date already exists (ID ${existing}). Nothing was saved.`, 'ADMIN_DUPLICATE_AUCTION');
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      // auctions has two unique keys, id (never inserted) and property_id, so ER_DUP_ENTRY here is a property_id clash.
      return await writeRepository.insertAuction(conn, { ...values, property_id: newPropertyId(bankName) });
    } catch (e) {
      if (e?.code !== 'ER_DUP_ENTRY' || attempt >= PROPERTY_ID_ATTEMPTS) throw e;
    }
  }
}

const toColumnValue = (field, v) => (field === 'listed' ? (v ? 1 : 0) : v ?? null);

/**
 * @param deps.getPool      () => writer pool (writerDb.js)
 * @param deps.readQuery    the app's READ ONLY pool adapter { query(sql, params) → [rows] } for the edit-record reads
 * @param deps.clearCaches  () => void, run after every commit
 * @param deps.audit        (entry) => void|Promise, run after every commit (admin.audit.js)
 */
export function createWriteService({ getPool, readQuery, clearCaches = () => {}, audit = () => {}, now = nowIstMicro, newPropertyId = propertyIdFor }) {
  const run = async (fn, opts) => {
    try { return await inTransaction(getPool(), fn, opts); } catch (e) { throw writerError(e); }
  };
  const after = async (admin, action, table, key, fields) => {
    clearCaches();
    await audit({ at: now(), adminId: admin.id, role: admin.role, action, table, key: String(key), fields });
  };
  const notFound = () => ApiError.notFound('That auction does not exist.', 'ADMIN_AUCTION_NOT_FOUND');

  return {
    // ---------- reads for the editor (read-only pool) ----------
    async auctionRecord(id) {
      const found = await writeRepository.auction(readQuery, id);
      if (!found) throw notFound();
      return toAuctionRecord(found);
    },
    async blogRecord(id) {
      const row = await writeRepository.blog(readQuery, id);
      if (!row) throw ApiError.notFound('That post does not exist.', 'ADMIN_BLOG_NOT_FOUND');
      return toBlogRecord(row);
    },

    // ---------- auctions ----------
    async createAuction(admin, body) {
      const t = now();
      const details = auctionRuleErrors(body, Object.keys(body), { creating: true, now: t });
      if (details.length) throw ApiError.badRequest('Some fields need attention.', details);
      const values = Object.fromEntries(Object.entries(AUCTION_COLUMNS).filter(([f]) => body[f] !== undefined).map(([f, c]) => [c, toColumnValue(f, body[f])]));
      Object.assign(values, { created_at: t, updated_at: t, created_by_email: admin.email });
      const record = await run(async (conn) => {
        const id = await createAuctionCore(conn, { values, bankName: body.bankName, newPropertyId });
        return toAuctionRecord(await writeRepository.auction(conn, id));
      }, { lock: 'auctionhub_admin_create_auction' });
      await after(admin, 'auction.create', 'auctions', record.id, Object.keys(body).filter((f) => body[f] != null));
      return record;
    },

    async updateAuction(admin, id, { version, changes }) {
      const t = now();
      const out = await run(async (conn) => {
        const found = await writeRepository.auction(conn, id);
        if (!found) throw notFound();
        const current = found.row;
        if ((current.updated_at ?? null) !== version) {
          throw ApiError.conflict('Someone else changed this auction after you opened it. Reload to see their changes, then edit again.', 'ADMIN_EDIT_CONFLICT');
        }
        const changed = Object.keys(changes).filter((f) => !same(f, current[AUCTION_COLUMNS[f]], changes[f]));
        if (!changed.length) return { record: toAuctionRecord(found), changed };
        const merged = { ...Object.fromEntries(Object.entries(AUCTION_COLUMNS).map(([f, c]) => [f, f === 'listed' ? bitOn(current[c]) : current[c]])), ...changes };
        const details = auctionRuleErrors(merged, changed, { creating: false, now: t });
        if (details.length) throw ApiError.badRequest('Some fields need attention.', details);
        const values = Object.fromEntries(changed.map((f) => [AUCTION_COLUMNS[f], toColumnValue(f, changes[f])]));
        values.updated_at = t;
        if (!(await writeRepository.updateAuction(conn, id, current.updated_at ?? null, values))) {
          throw ApiError.conflict('Someone else changed this auction while you were saving. Reload and try again.', 'ADMIN_EDIT_CONFLICT');
        }
        // The main image/notice changed: move the matching gallery/notice row with it (rows have no key of their own).
        for (const [field, kind] of [['imageUrl', 'images'], ['noticeUrl', 'notices']]) {
          const from = current[AUCTION_COLUMNS[field]];
          if (changed.includes(field) && from && changes[field]) await writeRepository.updateMediaRow(conn, kind, id, from, changes[field]);
        }
        return { record: toAuctionRecord(await writeRepository.auction(conn, id)), changed };
      });
      if (out.changed.length) await after(admin, 'auction.update', 'auctions', id, out.changed);
      return out;
    },

    // ---------- images and notices ----------
    async addMedia(admin, id, kind, url) {
      const record = await run(async (conn) => {
        if (!(await writeRepository.auctionExists(conn, id))) throw notFound();
        if (await writeRepository.mediaCount(conn, kind, id, url)) throw ApiError.conflict('That link is already attached to this auction.', 'ADMIN_MEDIA_EXISTS');
        await writeRepository.insertMediaRow(conn, kind, id, url);
        return toAuctionRecord(await writeRepository.auction(conn, id));
      });
      await after(admin, `auction.${kind}.add`, MEDIA[kind].table, id, [MEDIA[kind].column]);
      return record;
    },

    async updateMedia(admin, id, kind, { from, to }) {
      const t = now();
      const out = await run(async (conn) => {
        if (!(await writeRepository.auctionExists(conn, id))) throw notFound();
        if (await writeRepository.mediaCount(conn, kind, id, to)) throw ApiError.conflict('That link is already attached to this auction.', 'ADMIN_MEDIA_EXISTS');
        if (!(await writeRepository.updateMediaRow(conn, kind, id, from, to))) {
          throw ApiError.conflict('That link is no longer attached to this auction. Reload and try again.', 'ADMIN_EDIT_CONFLICT');
        }
        const mainChanged = (await writeRepository.updateMainMedia(conn, kind, id, from, to, t)) > 0;
        return { record: toAuctionRecord(await writeRepository.auction(conn, id)), mainChanged };
      });
      await after(admin, `auction.${kind}.update`, MEDIA[kind].table, id, [MEDIA[kind].column, ...(out.mainChanged ? [`auctions.${MEDIA[kind].main}`] : [])]);
      return out;
    },

    // ---------- blogs ----------
    async createBlog(admin, body) {
      const t = now();
      const values = Object.fromEntries(Object.entries(BLOG_COLUMNS).filter(([f]) => body[f] !== undefined).map(([f, c]) => [c, f === 'isFeatured' ? (body[f] ? 1 : 0) : body[f] ?? null]));
      Object.assign(values, { read_time: readTimeOf(body.content), created_at: t });
      const record = await run(async (conn) => {
        const existing = await writeRepository.duplicateBlog(conn, values.title);
        if (existing) throw ApiError.conflict(`A post with this title already exists (ID ${existing}). Nothing was saved.`, 'ADMIN_DUPLICATE_BLOG');
        return toBlogRecord(await writeRepository.blog(conn, await writeRepository.insertBlog(conn, values)));
      }, { lock: 'auctionhub_admin_create_blog' });
      await after(admin, 'blog.create', 'blogs', record.id, Object.keys(body).filter((f) => body[f] != null));
      return record;
    },

    async updateBlog(admin, id, { version, changes }) {
      const out = await run(async (conn) => {
        const row = await writeRepository.blog(conn, id);
        if (!row) throw ApiError.notFound('That post does not exist.', 'ADMIN_BLOG_NOT_FOUND');
        if (blogVersion(row) !== version) throw ApiError.conflict('Someone else changed this post after you opened it. Reload and edit again.', 'ADMIN_EDIT_CONFLICT');
        const previous = blogEditable(row);
        const next = (f) => (f === 'isFeatured' ? (changes[f] ? 1 : 0) : changes[f] ?? null);
        const changed = Object.keys(changes).filter((f) => previous[BLOG_COLUMNS[f]] !== next(f));
        if (!changed.length) return { record: toBlogRecord(row), changed };
        const values = Object.fromEntries(changed.map((f) => [BLOG_COLUMNS[f], next(f)]));
        if (changed.includes('content')) values.read_time = readTimeOf(changes.content);
        if (!(await writeRepository.updateBlog(conn, id, previous, values))) {
          throw ApiError.conflict('Someone else changed this post while you were saving. Reload and try again.', 'ADMIN_EDIT_CONFLICT');
        }
        return { record: toBlogRecord(await writeRepository.blog(conn, id)), changed };
      });
      if (out.changed.length) await after(admin, 'blog.update', 'blogs', id, out.changed);
      return out;
    },
  };
}
