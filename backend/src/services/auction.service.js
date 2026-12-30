import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { cached } from '../utils/cache.js';
import { noticeIndex } from '../media/noticeIndex.js';
import { buildListQuery, filtersPastInfo, statusSql, resolveSort } from './auctionQuery.js';
import {
  CARD_COLUMNS, DETAIL_COLUMNS, CATEGORY_RULES, OTHER_CATEGORY, POSSESSION_LABELS,
  RESIDENTIAL_SUBTYPES, addDaysIST, canonicalCity, categorySql, residentialSubtypeSql, cleanText, normalizePossession, nowIST, toCard, toDetail,
} from '../utils/auctionMapper.js';

const MIN = 60_000;
const OUTLIER_PRICE = 1e10; // ₹1,000 Cr: reserve prices above this are treated as entry errors in totals (D7)
const cols = (list) => list.map((c) => `\`${c}\``).join(', ');

/** Image paths reused across many listings: generic placeholders, shown as "no photo". */
export const getPlaceholderImages = () =>
  cached('placeholders', 10 * MIN, async () => {
    const rows = await query(
      `SELECT image_url AS u FROM auctions
        WHERE is_active = 1 AND image_url IS NOT NULL AND image_url <> ''
        GROUP BY image_url HAVING COUNT(*) >= ?`,
      [env.placeholderImageMinShares],
    );
    return new Set(rows.map((r) => cleanText(r.u)).filter(Boolean));
  });

/** Filter menu options with counts. Also the source of city spelling variants. */
export const getFilterOptions = () =>
  cached('filters', 5 * MIN, async () => {
    const now = nowIST();
    const cat = categorySql();
    const sub = residentialSubtypeSql();
    const [cityRows, bankRows, catRows, posRows, subRows] = await Promise.all([
      query(`SELECT TRIM(city_name) AS v, COUNT(*) AS n FROM auctions
              WHERE is_active = 1 AND city_name IS NOT NULL AND TRIM(city_name) <> '' GROUP BY v`),
      query(`SELECT TRIM(bank_name) AS v, COUNT(*) AS n FROM auctions
              WHERE is_active = 1 AND bank_name IS NOT NULL AND TRIM(bank_name) <> '' GROUP BY v`),
      query(`SELECT ${cat.sql} AS slug, COUNT(*) AS n, SUM(auction_date > ?) AS upcoming
               FROM auctions WHERE is_active = 1 GROUP BY slug`, [...cat.params, now]),
      query(`SELECT possession AS v, COUNT(*) AS n FROM auctions WHERE is_active = 1 GROUP BY possession`),
      query(`SELECT ${sub.sql} AS slug, COUNT(*) AS n, SUM(auction_date > ?) AS upcoming
               FROM auctions WHERE is_active = 1 GROUP BY slug`, [...sub.params, now]),
    ]);

    const cityMap = new Map();
    for (const r of cityRows) {
      const name = canonicalCity(r.v);
      if (!name) continue;
      const e = cityMap.get(name) ?? { value: name, label: name, count: 0, variants: [] };
      e.count += Number(r.n);
      e.variants.push(r.v);
      cityMap.set(name, e);
    }

    const bankMap = new Map();
    for (const r of bankRows) {
      const name = cleanText(r.v);
      if (!name) continue;
      const e = bankMap.get(name) ?? { value: r.v, label: name, count: 0 };
      e.count += Number(r.n);
      bankMap.set(name, e);
    }

    const catCounts = Object.fromEntries(catRows.map((r) => [r.slug, { count: Number(r.n), upcoming: Number(r.upcoming ?? 0) }]));
    const categories = [...CATEGORY_RULES, OTHER_CATEGORY].map((c) => ({
      value: c.slug, label: c.name, count: catCounts[c.slug]?.count ?? 0, upcoming: catCounts[c.slug]?.upcoming ?? 0,
    }));

    const subCounts = Object.fromEntries(subRows.filter((r) => r.slug).map((r) => [r.slug, { count: Number(r.n), upcoming: Number(r.upcoming ?? 0) }]));
    const residentialSubtypes = RESIDENTIAL_SUBTYPES.map((t) => ({
      value: t.slug, label: t.name, count: subCounts[t.slug]?.count ?? 0, upcoming: subCounts[t.slug]?.upcoming ?? 0,
    }));

    const pos = { physical: 0, symbolic: 0 };
    for (const r of posRows) { const p = normalizePossession(r.v); if (p) pos[p] += Number(r.n); }

    const byCount = (a, b) => b.count - a.count || a.label.localeCompare(b.label);
    return {
      cities: [...cityMap.values()].sort(byCount),
      banks: [...bankMap.values()].sort(byCount),
      categories,
      residentialSubtypes,
      possession: Object.entries(pos).map(([value, count]) => ({ value, label: POSSESSION_LABELS[value], count })),
    };
  });

/** Public filter options (city spelling variants stay on the server). */
export async function getPublicFilters() {
  const f = await getFilterOptions();
  return { ...f, cities: f.cities.map(({ variants, ...c }) => c) };
}

/** @param opts.member the caller has Premium: no limits on finished auctions. Default: public, limited while Premium is required. */
export async function listAuctions(filters, { member = false } = {}) {
  const publicOnly = env.premiumAccessRequired && !member;
  const now = nowIST();
  let cityVariants;
  if (filters.city) {
    const { cities } = await getFilterOptions();
    const want = canonicalCity(filters.city);
    cityVariants = cities.find((c) => c.value === want)?.variants ?? [];
  }
  const [placeholders, isNotice] = await Promise.all([getPlaceholderImages(), noticeIndex.noticeTest()]);
  const { where, params, orderBy, orderParams } = buildListQuery(filters, {
    now, cityVariants, placeholders: [...placeholders], mediaConfigured: Boolean(env.mediaBaseUrl), publicOnly,
  });
  const offset = (filters.page - 1) * filters.limit;

  const [rows, [{ total }]] = await Promise.all([
    query(`SELECT ${cols(CARD_COLUMNS)} FROM auctions WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, ...orderParams, filters.limit, offset]),
    query(`SELECT COUNT(*) AS total FROM auctions WHERE ${where}`, params),
  ]);

  const t = Number(total);
  return {
    items: rows.map((r) => toCard(r, { now, placeholders, isNotice })),
    meta: { page: filters.page, limit: filters.limit, total: t, totalPages: Math.max(1, Math.ceil(t / filters.limit)), sort: resolveSort(filters), status: filters.status,
      // Finished auctions were left out because they can't be filtered by price or date without Premium.
      ...(publicOnly && filtersPastInfo(filters) && ['past', 'all'].includes(filters.status) ? { pastFiltersLocked: true } : {}) },
  };
}

export async function getFeatured(limit) {
  const now = nowIST();
  const [placeholders, isNotice] = await Promise.all([getPlaceholderImages(), noticeIndex.noticeTest()]);
  const ph = placeholders.size ? [...placeholders] : [''];
  const up = statusSql('upcoming', now);
  const rows = await query(
    `SELECT ${cols(CARD_COLUMNS)} FROM auctions
      WHERE is_active = 1 AND ${up.sql} AND reserve_price IS NOT NULL
      ORDER BY (image_url IS NOT NULL AND image_url <> '' AND image_url NOT IN (?)) DESC, auction_date ASC, id ASC
      LIMIT ?`,
    [...up.params, ph, limit],
  );
  return rows.map((r) => toCard(r, { now, placeholders, isNotice }));
}

export const getStats = () =>
  cached('stats', 5 * MIN, async () => {
    const now = nowIST();
    const in7 = addDaysIST(now, 7);
    const [[s], filters] = await Promise.all([
      query(
        `SELECT COUNT(*) AS active,
                SUM(auction_date > ?) AS upcoming,
                SUM(auction_date > ? AND auction_date <= ?) AS next7Days,
                SUM(CASE WHEN auction_date > ? AND reserve_price <= ? THEN reserve_price END) AS upcomingReserve
           FROM auctions WHERE is_active = 1`,
        [now, now, in7, now, OUTLIER_PRICE],
      ),
      getFilterOptions(),
    ]);
    return {
      activeListings: Number(s.active),
      upcomingAuctions: Number(s.upcoming ?? 0),
      next7Days: Number(s.next7Days ?? 0),
      upcomingReserveValue: Number(s.upcomingReserve ?? 0),
      cities: filters.cities.length,
      banks: filters.banks.length,
      categories: filters.categories.map(({ value, label, count, upcoming }) => ({ value, label, count, upcoming })),
      generatedAt: new Date().toISOString(),
    };
  });

export async function getAuction(idOrPropertyId) {
  const isNumeric = /^\d{1,18}$/.test(idOrPropertyId);
  const [row] = await query(
    `SELECT ${cols(DETAIL_COLUMNS)} FROM auctions
      WHERE is_active = 1 AND (${isNumeric ? 'id = ? OR ' : ''}property_id = ?) LIMIT 1`,
    isNumeric ? [idOrPropertyId, idOrPropertyId] : [idOrPropertyId],
  );
  if (!row) return null;
  const [images, notices, placeholders, isNotice] = await Promise.all([
    query('SELECT image_url AS u FROM auction_images WHERE auction_id = ?', [row.id]),
    query('SELECT notice_url AS u FROM auction_notices WHERE auction_id = ?', [row.id]),
    getPlaceholderImages(),
    noticeIndex.noticeTest(),
  ]);
  const detail = toDetail(row, { images: images.map((r) => r.u), notices: notices.map((r) => r.u), placeholders, isNotice, now: nowIST() });
  // Bank contact text can name individual officers. It is published only when the owner has
  // explicitly allowed it (SHOW_BANK_CONTACT_DETAILS=true, decision D4); otherwise the field is withheld.
  if (!env.showBankContactDetails) {
    detail.bankContactWithheld = Boolean(detail.bankContactDetails);
    detail.bankContactDetails = null;
  }
  return detail;
}
