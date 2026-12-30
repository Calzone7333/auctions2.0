/**
 * Pure functions that turn raw `auctions` rows into clean API objects.
 * All cleanup happens here, on the way out. The database is never modified.
 */
import { env } from '../config/env.js';

// ---------------------------------------------------------------- categories
// Applied in order; first match wins. Patterns are shared with SQL (MySQL 8 ICU REGEXP),
// so they must use syntax valid in both ICU and JavaScript.
export const CATEGORY_RULES = [
  { slug: 'gold', name: 'Gold & Jewellery', pattern: '\\b(gold\\b|jewel|ornaments?\\b|bullion)' },
  { slug: 'agricultural', name: 'Agricultural Land', pattern: '\\b(agri|farm|plantation|orchard)' },
  // "Car" but not "car parking" (a flat with a covered car park is still a flat).
  { slug: 'vehicles', name: 'Vehicles', pattern: '\\b(cars?\\b(?!\\s*park)|vehicles?\\b|trucks?\\b|lorry|lorries|bus(es)?\\b(?!\\s*(stand|stop|terminus|depot))|tractors?\\b|two[- ]?wheelers?|bikes?\\b|scooters?\\b|motor ?cycles?)' },
  // "machiner" also matches the spellings in the data: Machinery, MACHINERIES, Machineri.
  { slug: 'machinery', name: 'Machinery & Equipment', pattern: '\\b(machiner|machines?\\b|excavators?|jcb|equipment|generators?\\b)' },
  { slug: 'industrial', name: 'Industrial & Warehousing', pattern: '\\b(industr|factory|factories|shed|warehouse|godown|mill)' },
  { slug: 'commercial', name: 'Commercial Spaces', pattern: '\\b(commercial|shop|office|showroom|hotel|hospital|complex|mall|lodge|restaurant|marriage hall|kalyana mandapam)' },
  { slug: 'apartments', name: 'Apartments & Flats', pattern: '\\b(flat|apartment|floor)' },
  { slug: 'houses', name: 'Independent Houses', pattern: '\\b(house|villa|bungalow|duplex|building|independent|residence|home)' },
  { slug: 'land', name: 'Land & Plots', pattern: '\\b(land|plot|site|vacant)' },
];
export const OTHER_CATEGORY = { slug: 'other', name: 'Other' };
export const CATEGORY_SLUGS = [...CATEGORY_RULES.map((c) => c.slug), OTHER_CATEGORY.slug];
/**
 * Named groups of category slugs, accepted wherever a category filter is (public listing API).
 * residential: flats and independent houses/villas are shown together as "Residential".
 */
export const CATEGORY_GROUPS = {
  residential: { name: 'Residential', slugs: ['apartments', 'houses'] },
  property: { name: 'All properties', slugs: ['apartments', 'houses', 'commercial', 'industrial', 'land', 'agricultural'] },
  'machinery-vehicles': { name: 'Machinery & Vehicles', slugs: ['vehicles', 'machinery'] },
};
/** 'residential' → ['apartments','houses']; a plain slug → [slug]. */
export const categorySlugsFor = (value) => CATEGORY_GROUPS[value]?.slugs ?? [value];
const categoryBySlug = Object.fromEntries([...CATEGORY_RULES, OTHER_CATEGORY].map((c) => [c.slug, c]));
const compiledRules = CATEGORY_RULES.map((r) => ({ ...r, re: new RegExp(r.pattern, 'i') }));

export function categorize(propertyType) {
  const t = cleanText(propertyType) ?? '';
  const rule = compiledRules.find((r) => r.re.test(t));
  const c = rule ?? OTHER_CATEGORY;
  return { slug: c.slug, name: c.name };
}
export const categoryName = (slug) => categoryBySlug[slug]?.name ?? null;

/** SQL `CASE` that computes the same category slug in MySQL. Returns { sql, params }. */
export function categorySql(column = 'property_type') {
  const whens = CATEGORY_RULES.map(() => `WHEN ${column} REGEXP ? THEN ?`).join(' ');
  return {
    sql: `(CASE ${whens} ELSE '${OTHER_CATEGORY.slug}' END)`,
    params: CATEGORY_RULES.flatMap((r) => [`(?i)${r.pattern}`, r.slug]),
  };
}

// ---------------------------------------------------------------- residential subtypes
/**
 * Finer split of the Residential group, derived from the same free-text `property_type` (no new column):
 *   apartment          = category 'apartments' (flat / apartment / floor)
 *   duplex             = category 'houses' whose type mentions "duplex"
 *   independent-house  = every other 'houses' row (house, villa, bungalow, building, residence, …)
 * Rows outside Residential (incl. empty or unrecognised types → 'other') have no subtype, so they never match.
 */
export const RESIDENTIAL_SUBTYPES = [
  { slug: 'apartment', name: 'Flat' },
  { slug: 'independent-house', name: 'Independent House' },
  { slug: 'duplex', name: 'Duplex House' },
];
export const RESIDENTIAL_SUBTYPE_SLUGS = RESIDENTIAL_SUBTYPES.map((s) => s.slug);
const DUPLEX_PATTERN = '\\bduplex';
const duplexRe = new RegExp(DUPLEX_PATTERN, 'i');

/** 'apartment' | 'independent-house' | 'duplex' | null, from a free-text property type. */
export function residentialSubtype(propertyType) {
  const { slug } = categorize(propertyType);
  if (slug === 'apartments') return 'apartment';
  if (slug === 'houses') return duplexRe.test(cleanText(propertyType) ?? '') ? 'duplex' : 'independent-house';
  return null;
}

/** SQL expression computing residentialSubtype() in MySQL (NULL outside Residential). Returns { sql, params }. */
export function residentialSubtypeSql(column = 'property_type') {
  const c = categorySql(column);
  return {
    sql: `(CASE ${c.sql} WHEN 'apartments' THEN 'apartment' WHEN 'houses' THEN (CASE WHEN ${column} REGEXP ? THEN 'duplex' ELSE 'independent-house' END) END)`,
    params: [...c.params, `(?i)${DUPLEX_PATTERN}`],
  };
}

// ---------------------------------------------------------------- text
const PICTO = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D\u20E3]/gu;

/** Trim, drop emoji, collapse spaces. Empty → null. */
export function cleanText(v) {
  if (v == null) return null;
  const s = String(v).replace(PICTO, '').replace(/[ \t\u00A0]+/g, ' ').trim();
  return s === '' ? null : s;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

/** Plain text for long fields: HTML tags removed, entities decoded, line breaks kept. */
export function plainText(v) {
  if (v == null) return null;
  let s = String(v)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h\d)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m]);
  s = s.replace(PICTO, '').replace(/\r\n?/g, '\n').replace(/[ \t\u00A0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s === '' ? null : s;
}

// ---------------------------------------------------------------- cities
// Known spelling variants → canonical name (keys are lowercase).
const CITY_ALIASES = {
  kancheepuram: 'Kanchipuram',
  kanchipuram: 'Kanchipuram',
  thiruvallur: 'Tiruvallur',
  tiruvallur: 'Tiruvallur',
};
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

export function canonicalCity(v) {
  const s = cleanText(v);
  if (!s) return null;
  return CITY_ALIASES[s.toLowerCase()] ?? titleCase(s);
}

// ---------------------------------------------------------------- possession
export function normalizePossession(v) {
  const s = (cleanText(v) ?? '').toLowerCase();
  if (/ph?ys/.test(s)) return 'physical';
  if (/sym/.test(s)) return 'symbolic';
  return null;
}
export const POSSESSION_LABELS = { physical: 'Physical', symbolic: 'Symbolic' };

// ---------------------------------------------------------------- dates (stored as IST, no zone)
const IST_OFFSET_MIN = 330;

/** Current Indian time as 'YYYY-MM-DD HH:MM:SS', comparable with stored DATETIME values. */
export function nowIST(date = new Date()) {
  return new Date(date.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}
export function addDaysIST(ist, days) {
  const d = new Date(`${ist.replace(' ', 'T')}Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** '2026-12-29 11:00:00.000000' → { iso: '2026-12-29T11:00:00+05:30', timeKnown: true } */
export function istToIso(v) {
  if (!v) return { iso: null, timeKnown: false };
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(v));
  if (!m) return { iso: null, timeKnown: false };
  return { iso: `${m[1]}T${m[2]}+05:30`, timeKnown: m[2] !== '00:00:00' };
}
const ist19 = (v) => (v ? String(v).slice(0, 19) : null);

/** Status rule shared with the SQL in auctionQuery.js. */
export function deriveStatus(auctionDate, auctionEndDate, now = nowIST()) {
  const start = ist19(auctionDate);
  const end = ist19(auctionEndDate);
  if (!start) return 'tbc';
  if (start > now) return 'upcoming';
  if (end && end > now) return 'live';
  if (!end && start.slice(0, 10) === now.slice(0, 10)) return 'live';
  return 'closed';
}

// ---------------------------------------------------------------- media
export function mediaUrl(path) {
  const p = cleanText(path);
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return encodeURI(decodeSafe(p));
  if (!p.startsWith('/')) return null;
  if (!env.mediaBaseUrl) return null; // base not configured yet → frontend shows a placeholder
  return env.mediaBaseUrl + encodeURI(decodeSafe(p));
}
const decodeSafe = (s) => { try { return decodeURI(s); } catch { return s; } };

const DOC_TYPES = { pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', mp4: 'video', webm: 'video' };

export function toDocument(path) {
  const p = cleanText(path);
  if (!p) return null;
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(p)?.[1]?.toLowerCase();
  const type = DOC_TYPES[ext];
  if (!type) return null; // .crdownload and unknown types are skipped
  const url = mediaUrl(p);
  if (!url) return null;
  return { url, type }; // unsigned: only an authorised route signs it (media/signedUploads.js)
}

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const uniq = (arr) => [...new Set(arr.filter(Boolean))];

// ---------------------------------------------------------------- row mappers
export function displayTitle(row) {
  const t = cleanText(row.title);
  if (t) return t;
  const type = cleanText(row.property_type);
  const place = [cleanText(row.locality), canonicalCity(row.city_name)].filter(Boolean).join(', ');
  if (type && place) return `${type} in ${place}`;
  return type ?? (place ? `Property in ${place}` : 'Bank auction property');
}

export function cleanArea(v) {
  const s = cleanText(v);
  return s && /\d/.test(s) ? s : null;
}

export const CARD_COLUMNS = [
  'id', 'property_id', 'title', 'property_type', 'city_name', 'locality', 'bank_name',
  'reserve_price', 'emd_amount', 'auction_date', 'auction_end_date', 'image_url', 'possession',
];
export const DETAIL_COLUMNS = [
  ...CARD_COLUMNS, 'description', 'location', 'area', 'bid_increment', 'emd_last_date',
  'inspection_date', 'bank_contact_details', 'notice_url', 'updated_at',
];
// Deliberately never selected: borrower_name (personal data, D4), created_by_email (staff),
// contact_officer / contact_number / ownership / facing (always empty).

/** List/card shape. ctx.placeholders = Set of image paths treated as "no photo"; ctx.isNotice(path) = it's a sale notice, never a photo. */
export function toCard(row, ctx = {}) {
  const now = ctx.now ?? nowIST();
  const start = istToIso(row.auction_date);
  const end = istToIso(row.auction_end_date);
  const img = cleanText(row.image_url);
  return {
    id: Number(row.id),
    propertyId: cleanText(row.property_id),
    title: displayTitle(row),
    category: categorize(row.property_type),
    propertyType: cleanText(row.property_type),
    city: canonicalCity(row.city_name),
    locality: cleanText(row.locality),
    bankName: cleanText(row.bank_name),
    reservePrice: num(row.reserve_price),
    emdAmount: num(row.emd_amount),
    auctionDate: start.iso,
    auctionTimeKnown: start.timeKnown,
    auctionEndDate: end.iso,
    status: deriveStatus(row.auction_date, row.auction_end_date, now),
    possession: normalizePossession(row.possession),
    image: img && !ctx.placeholders?.has(img) && !ctx.isNotice?.(img) ? mediaUrl(img) : null,
  };
}

export function toDetail(row, { images = [], notices = [], ...rest } = {}) {
  // This auction's own notices count as notices too, however the links are written.
  const own = new Set([row.notice_url, ...notices].map(cleanText).filter(Boolean).map((p) => mediaUrl(p) ?? p));
  const ctx = { ...rest, isNotice: (p) => own.has(mediaUrl(p) ?? p) || Boolean(rest.isNotice?.(p)) };
  const card = toCard(row, ctx);
  const gallery = uniq([row.image_url, ...images].map(cleanText).filter((p) => p && !ctx.placeholders?.has(p) && !ctx.isNotice(p)).map(mediaUrl));
  const seen = new Set();
  const documents = [row.notice_url, ...notices].map(toDocument).filter((d) => d && !seen.has(d.url) && seen.add(d.url));
  const emdLast = istToIso(row.emd_last_date);
  const inspection = istToIso(row.inspection_date);
  return {
    ...card,
    description: plainText(row.description),
    location: plainText(row.location),
    area: cleanArea(row.area),
    bidIncrement: num(row.bid_increment),
    emdLastDate: emdLast.iso,
    emdLastTimeKnown: emdLast.timeKnown,
    inspectionDate: inspection.iso,
    bankContactDetails: plainText(row.bank_contact_details),
    gallery,
    documents,
    updatedAt: istToIso(row.updated_at).iso,
  };
}

// ---------------------------------------------------------------- past auctions (Premium)
/** What a finished auction shows without Premium: that it took place, for which property, where and by which bank. */
const PAST_INFO = ['reservePrice', 'emdAmount', 'auctionDate', 'auctionEndDate'];
/** Card or detail object → the same, with a finished auction's price and dates removed. Others are returned unchanged. */
export function hidePastInfo(item) {
  if (item.status !== 'closed') return item;
  const out = { ...item, auctionTimeKnown: false, pastLocked: true };
  for (const k of PAST_INFO) out[k] = null;
  return out;
}

// ---------------------------------------------------------------- login-gated preview
export const SUMMARY_MAX = 240;

/** Up to `max` characters, cut on a word boundary, with "…" when cut. */
export function summarize(text, max = SUMMARY_MAX) {
  if (!text) return { summary: null, truncated: false };
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return { summary: flat, truncated: false };
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  const base = (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–]+$/, '');
  return { summary: `${base}…`, truncated: true };
}

const present = (v) => (Array.isArray(v) ? v.length > 0 : v != null && v !== '');

/** What anyone sees while Premium is required. An allow-list: a field added to the detail later stays private until listed here. */
const PREMIUM_PREVIEW_FIELDS = ['id', 'propertyId', 'title', 'category', 'propertyType', 'city', 'locality', 'bankName', 'reservePrice', 'emdAmount',
  'auctionDate', 'auctionTimeKnown', 'auctionEndDate', 'status', 'possession', 'image', 'bankContactWithheld', 'updatedAt'];
/**
 * Preview while Premium is required. No part of the description, nothing about the notice (no name, type, number or
 * link), and a finished auction's price and dates are removed. `locked` only names the kinds of content there are.
 */
export function toPremiumPreview(detail) {
  const pub = Object.fromEntries(PREMIUM_PREVIEW_FIELDS.filter((k) => detail[k] !== undefined).map((k) => [k, detail[k]]));
  const item = hidePastInfo(pub);
  const locked = item.pastLocked && PAST_INFO.some((k) => present(detail[k])) ? ['pastAuction'] : [];
  for (const k of ['description', 'location', 'area', 'bidIncrement', 'emdLastDate', 'inspectionDate']) if (present(detail[k])) locked.push(k);
  if ((detail.gallery ?? []).some((u) => u !== detail.image)) locked.push('gallery');
  if (present(detail.documents)) locked.push('documents');
  if (present(detail.bankContactDetails)) locked.push('bankContactDetails');
  return { ...item, access: 'preview', requires: 'premium', locked };
}

/**
 * Public preview of a full detail object (toDetail + the D4 bank-contact rule already applied).
 * Locked fields are removed, not nulled. `locked` lists only fields that hold content this preview doesn't show,
 * so an empty list means there is nothing more to see.
 */
export function toPreview(detail) {
  const {
    description, location, area, bidIncrement, emdLastDate, emdLastTimeKnown, inspectionDate,
    gallery = [], documents = [], bankContactDetails, ...pub
  } = detail;
  const { summary, truncated } = summarize(description);
  const locked = [];
  if (truncated) locked.push('description');
  for (const [k, v] of Object.entries({ location, area, bidIncrement, emdLastDate, inspectionDate })) if (present(v)) locked.push(k);
  if (gallery.some((u) => u !== pub.image)) locked.push('gallery'); // photos beyond the main one shown in the preview
  if (present(documents)) locked.push('documents');
  if (present(bankContactDetails)) locked.push('bankContactDetails');
  return {
    ...pub,
    access: 'preview',
    summary,
    summaryTruncated: truncated,
    galleryCount: gallery.length,
    documentCount: documents.length,
    locked,
  };
}
