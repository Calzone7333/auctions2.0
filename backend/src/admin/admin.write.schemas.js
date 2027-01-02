/**
 * Request bodies for Add and Edit (docs/admin-add-edit-plan.md §2). Strict: an unknown field is a 400, so read-only
 * columns (id, property_id, created_at, created_by_email, updated_at, read_time) can never be sent.
 * Limits come from the column types and the real data (25 Dec 2026): longest title 105, description 10,070,
 * bank 64, city 27; every stored link is "/uploads/<simple name>" (≤204 chars) or https on one known host.
 */
import { z } from 'zod';

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const blankToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);

const text = (max, { min = 1, multiline = false } = {}) => z.string().trim()
  .min(min, min > 1 ? `Use at least ${min} characters.` : 'Required.')
  .max(max, `Use at most ${max.toLocaleString('en-IN')} characters.`)
  .refine((s) => !CONTROL.test(s) && (multiline || !/[\r\n]/.test(s)), 'Contains characters that are not allowed.');
const optionalText = (max, opts) => z.preprocess(blankToNull, text(max, opts).nullable());

/** Rupees with up to 2 decimals, > 0, ≤ ₹10,000 Cr (decimal(38,2)). Returned as a string, never a float. */
const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(/,/g, ''))
  .refine((s) => /^\d{1,12}(\.\d{1,2})?$/.test(s), 'Enter an amount in rupees, up to 2 decimals.')
  .refine((s) => Number(s) > 0, 'Enter an amount above zero.')
  .refine((s) => Number(s) <= 1e11, 'That is above ₹10,000 Cr. Check the amount.')
  .transform((s) => Number(s).toFixed(2));
const optionalMoney = z.preprocess((v) => (v === '' ? null : v), money.nullable());

/** "YYYY-MM-DDTHH:MM[:SS]" (Indian time, as typed) → "YYYY-MM-DD HH:MM:SS" for a DATETIME column. */
const dateTime = z.string().trim()
  .regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/, 'Enter a date and time.')
  .refine((s) => {
    // Zod runs this even when the regex above failed: leave that case to the regex's message.
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(s)) return true;
    const [d, t] = s.split(/[T ]/);
    const [y, mo, da] = d.split('-').map(Number);
    const [h, mi, se = 0] = t.split(':').map(Number);
    const x = new Date(Date.UTC(y, mo - 1, da, h, mi, se));
    return y >= 2000 && y <= 2100 && x.getUTCMonth() === mo - 1 && x.getUTCDate() === da && h < 24 && mi < 60 && se < 60;
  }, 'That date does not exist.')
  .transform((s) => { const [d, t] = s.split(/[T ]/); return `${d} ${t.length === 5 ? `${t}:00` : t}`; });
const optionalDateTime = z.preprocess(blankToNull, dateTime.nullable());

const EXT = { image: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'], notice: ['pdf', 'jpg', 'jpeg', 'png', 'webp'] };
/** A stored media link: "/uploads/<name>.<ext>" on the media host, or https:// on an allowed host. */
export function mediaUrl(kind, hosts, max = 500) {
  const ext = EXT[kind];
  return z.string().trim().max(max, `Use at most ${max} characters.`).refine((s) => {
    const name = s.startsWith('/uploads/') ? s : (() => {
      try {
        const u = new URL(s);
        return u.protocol === 'https:' && !u.username && !u.password && hosts.includes(u.hostname.toLowerCase()) ? u.pathname : null;
      } catch { return null; }
    })();
    if (!name) return false;
    if (s.startsWith('/uploads/') && !/^\/uploads\/[A-Za-z0-9._~()%+-]{1,480}$/.test(s)) return false;
    return ext.includes(name.split('.').pop().toLowerCase());
  }, `Use a /uploads/… path or an https link on ${hosts.join(', ') || 'the media host'}, ending in .${ext.join(', .')}.`);
}

const phone = z.preprocess(blankToNull, z.string().trim().max(100).regex(/^[0-9+()\-\s,/]{6,100}$/, 'Use digits, spaces and + ( ) - , / only.').nullable());

export function createWriteSchemas({ mediaHosts = [] } = {}) {
  const hosts = mediaHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  const auctionFields = {
    title: text(255, { min: 5 }),
    bankName: text(120),
    city: text(80),
    propertyType: text(255),
    reservePrice: money,
    auctionDate: dateTime,
    listed: z.boolean(),
    auctionEndDate: optionalDateTime,
    emdLastDate: optionalDateTime,
    inspectionDate: optionalDateTime,
    emdAmount: optionalMoney,
    bidIncrement: optionalMoney,
    description: optionalText(20_000, { multiline: true }),
    locality: optionalText(255),
    location: optionalText(255),
    area: optionalText(255),
    facing: optionalText(255),
    ownership: optionalText(255),
    possession: optionalText(255),
    bankContactDetails: optionalText(2000, { multiline: true }),
    contactOfficer: optionalText(255),
    contactNumber: phone,
    borrowerName: optionalText(255),
    imageUrl: z.preprocess(blankToNull, mediaUrl('image', hosts).nullable()),
    noticeUrl: z.preprocess(blankToNull, mediaUrl('notice', hosts).nullable()),
  };
  const REQUIRED = ['title', 'bankName', 'city', 'propertyType', 'reservePrice', 'auctionDate'];
  const auctionCreate = z.object(Object.fromEntries(Object.entries(auctionFields).map(([k, s]) => [k,
    REQUIRED.includes(k) ? s : k === 'listed' ? s.default(false) : s.optional()]))).strict();
  const changes = (fields) => z.object(fields).partial().strict()
    .refine((o) => Object.keys(o).length > 0, 'Change at least one field.');

  const blogFields = {
    title: text(255, { min: 5 }),
    content: text(60_000, { multiline: true }).refine((s) => Buffer.byteLength(s, 'utf8') <= 65_000, 'The post is too long for the database (64 KB).'),
    isFeatured: z.boolean(),
    author: optionalText(255),
    category: optionalText(255),
    excerpt: optionalText(500, { multiline: true }),
    imageUrl: z.preprocess(blankToNull, mediaUrl('image', hosts, 255).nullable()),
  };

  return {
    auctionCreate,
    auctionUpdate: z.object({
      /** updated_at exactly as last read ("YYYY-MM-DD HH:MM:SS[.ffffff]"): the edit-conflict check. */
      version: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/, 'Reload the record and try again.'),
      changes: changes(auctionFields),
    }).strict(),
    mediaAdd: (kind) => z.object({ url: mediaUrl(kind, hosts) }).strict(),
    mediaUpdate: (kind) => z.object({ from: z.string().min(1).max(2048), to: mediaUrl(kind, hosts) }).strict()
      .refine((b) => b.from !== b.to, { message: 'The new link is the same as the old one.', path: ['to'] }),
    blogCreate: z.object({
      title: blogFields.title, content: blogFields.content, isFeatured: blogFields.isFeatured.default(false),
      author: blogFields.author.optional(), category: blogFields.category.optional(), excerpt: blogFields.excerpt.optional(), imageUrl: blogFields.imageUrl.optional(),
    }).strict(),
    blogUpdate: z.object({
      /** SHA-256 of the post's editable values as last read (blogs has no updated_at). */
      version: z.string().regex(/^[a-f0-9]{64}$/, 'Reload the post and try again.'),
      changes: changes(blogFields),
    }).strict(),
  };
}

export const idParam = z.object({ id: z.string().regex(/^\d{1,18}$/, 'Use a numeric id.') }).strict();
export const mediaKindParam = z.object({ id: z.string().regex(/^\d{1,18}$/), kind: z.enum(['images', 'notices']) }).strict();
/** POST /uploads/:kind (admin.upload.js). */
export const uploadKindParam = z.object({ kind: z.enum(['images', 'notices']) }).strict();
