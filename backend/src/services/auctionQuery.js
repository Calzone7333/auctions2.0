/**
 * Builds the WHERE / ORDER BY for auction listings from validated filters.
 * Pure (no DB access) so it can be unit-tested; all values go into `params`.
 */
import { categorySlugsFor, categorySql, residentialSubtypeSql } from '../utils/auctionMapper.js';

export const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** SQL fragments for the status rule (mirrors deriveStatus in auctionMapper.js). */
export function statusSql(status, now) {
  const today = now.slice(0, 10);
  const live = '((auction_end_date IS NOT NULL AND auction_end_date > ?) OR (auction_end_date IS NULL AND DATE(auction_date) = ?))';
  switch (status) {
    case 'upcoming': return { sql: 'auction_date > ?', params: [now] };
    case 'live': return { sql: `auction_date <= ? AND ${live}`, params: [now, now, today] };
    case 'past': return { sql: `auction_date <= ? AND NOT ${live}`, params: [now, now, today] };
    case 'tbc': return { sql: 'auction_date IS NULL', params: [] };
    default: return null;
  }
}

const SORT_SQL = {
  // Upcoming first (soonest first), then everything else (most recent first).
  relevance: '(auction_date > ?) DESC, CASE WHEN auction_date > ? THEN auction_date END ASC, auction_date IS NULL, auction_date DESC, id DESC',
  date_asc: 'auction_date IS NULL, auction_date ASC, id ASC',
  date_desc: 'auction_date IS NULL, auction_date DESC, id DESC',
  price_asc: 'reserve_price IS NULL, reserve_price ASC, id ASC',
  price_desc: 'reserve_price IS NULL, reserve_price DESC, id DESC',
  newest: 'created_at DESC, id DESC',
};
const DEFAULT_SORT = { upcoming: 'date_asc', live: 'date_asc', past: 'date_desc', tbc: 'newest', all: 'relevance' };
/** Sorts whose SQL contains `?` placeholders, and the values for them. */
const SORT_PARAMS = { relevance: (now) => [now, now] };

/** Filters that would tell something about a finished auction's price or dates. */
export const filtersPastInfo = (f) => [f.minPrice, f.maxPrice, f.from, f.to].some((v) => v != null);
/** The reserve price as someone without Premium may know it: NULL once the auction is finished. */
export function publicPriceSql(now) {
  const p = statusSql('past', now);
  return { sql: `(CASE WHEN ${p.sql} THEN NULL ELSE reserve_price END)`, params: p.params };
}

export const resolveSort = (f) => f.sort ?? DEFAULT_SORT[f.status] ?? 'newest';

/**
 * @param f   validated filters (listQuerySchema output)
 * @param ctx { now, cityVariants?: string[], placeholders?: string[], mediaConfigured?: boolean, publicOnly?: boolean }
 *            cityVariants = raw DB spellings for f.city; placeholders = image paths treated as "no photo"
 *            publicOnly = the caller has no Premium: a finished auction's price and dates, and the full address, are
 *            Premium, so they can't be found out by filtering, sorting or searching either.
 * @returns { where, params, orderBy, orderParams } (orderParams go after params, before LIMIT/OFFSET)
 */
export function buildListQuery(f, ctx) {
  const where = ['is_active = 1'];
  const params = [];
  const add = (sql, ...p) => { where.push(sql); params.push(...p); };

  const st = statusSql(f.status, ctx.now);
  if (st) add(st.sql, ...st.params);

  const finished = statusSql('past', ctx.now);
  // Price and date filters then apply to auctions that aren't finished; finished ones don't match any.
  if (ctx.publicOnly && filtersPastInfo(f)) add(`COALESCE(${finished.sql}, 0) = 0`, ...finished.params);

  if (f.q) {
    add(`CONCAT_WS(' ', title, locality, ${ctx.publicOnly ? '' : 'location, '}city_name, property_type, bank_name, property_id) LIKE ?`, `%${escapeLike(f.q)}%`);
  }
  if (f.category) {
    const c = categorySql();
    add(`${c.sql} IN (?)`, ...c.params, categorySlugsFor(f.category));
  }
  if (f.subtype?.length) {
    const s = residentialSubtypeSql();
    add(`${s.sql} IN (?)`, ...s.params, f.subtype);
  }
  if (f.city) {
    if (ctx.cityVariants?.length) add('TRIM(city_name) IN (?)', ctx.cityVariants);
    else where.push('1 = 0'); // unknown city → no results, not an error
  }
  if (f.bank) add('TRIM(bank_name) = ?', f.bank);
  if (f.minPrice != null) add('reserve_price >= ?', f.minPrice);
  if (f.maxPrice != null) add('reserve_price <= ?', f.maxPrice);
  if (f.from) add('auction_date >= ?', `${f.from} 00:00:00`);
  if (f.to) add('auction_date <= ?', `${f.to} 23:59:59.999999`);
  if (f.possession === 'physical') add('possession REGEXP ?', '(?i)ph?ys');
  if (f.possession === 'symbolic') add('possession REGEXP ?', '(?i)sym');
  if (f.hasImage) {
    // Only rows whose image can actually be shown: absolute URLs, or /uploads paths when the media host is configured.
    const usable = ctx.mediaConfigured ? "(image_url LIKE 'http%' OR image_url LIKE '/uploads/%')" : "image_url LIKE 'http%'";
    add(`image_url IS NOT NULL AND ${usable} AND TRIM(image_url) NOT IN (?)`, ctx.placeholders?.length ? ctx.placeholders : ['']);
  }

  const sort = resolveSort(f);
  if (ctx.publicOnly && (sort === 'price_asc' || sort === 'price_desc')) {
    const p = publicPriceSql(ctx.now); // finished auctions come last, in no order that says anything about their price
    return { where: where.join(' AND '), params, orderBy: `${p.sql} IS NULL, ${p.sql} ${sort === 'price_asc' ? 'ASC' : 'DESC'}, id DESC`, orderParams: [...p.params, ...p.params] };
  }
  return { where: where.join(' AND '), params, orderBy: SORT_SQL[sort], orderParams: SORT_PARAMS[sort]?.(ctx.now) ?? [] };
}
