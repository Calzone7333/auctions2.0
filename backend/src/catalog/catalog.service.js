/**
 * Public catalogue and listing facets: read-only, computed from `auctions` on every cache miss.
 *
 * There is no category table: categories are derived from the free-text `property_type` by the shared rules in
 * utils/auctionMapper.js (CATEGORY_RULES, CATEGORY_GROUPS). This module only exposes that structure with real counts,
 * so the website's navigation, hubs and filters never carry their own copy of category names or numbers.
 *
 * Counts follow the listings API exactly: facets are built with the same WHERE builder as GET /api/auctions
 * (services/auctionQuery.js buildListQuery), so `total` here equals `meta.total` there for the same parameters.
 * Only listed auctions (is_active = 1) are ever counted. No personal data is read.
 */
import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { cached } from '../utils/cache.js';
import {
  CATEGORY_GROUPS, CATEGORY_RULES, OTHER_CATEGORY, POSSESSION_LABELS, RESIDENTIAL_SUBTYPES,
  canonicalCity, categorySlugsFor, categorySql, cleanText, normalizePossession, nowIST, residentialSubtypeSql,
} from '../utils/auctionMapper.js';
import { buildListQuery, publicPriceSql, statusSql } from '../services/auctionQuery.js';
import { getFilterOptions, getPlaceholderImages } from '../services/auction.service.js';

const MIN = 60_000;

/**
 * The three top-level hubs of the website. `category` is the value the listings API accepts for the whole hub,
 * so a hub's count is exactly what GET /api/auctions?category=<category>&status=all returns.
 */
export const HUBS = Object.freeze([
  { slug: 'property', name: 'Property', category: 'property' },
  { slug: 'machinery-vehicles', name: 'Machinery & Vehicles', category: 'machinery-vehicles' },
  { slug: 'gold', name: 'Gold', category: 'gold' },
]);

export const STATUSES = Object.freeze([
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'live', label: 'Live now' },
  { value: 'past', label: 'Past' },
  { value: 'tbc', label: 'Date TBC' },
]);

const ALL_CATEGORIES = [...CATEGORY_RULES, OTHER_CATEGORY];
const nameOf = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.slug, c.name]));
const num = (v) => Number(v ?? 0);
const TYPES_PER_CATEGORY = 8;
const TYPES_IN_FACETS = 30;

/** "SUM(CASE WHEN <status> …)" columns for every status, with their parameters in order. */
function statusSums(now) {
  const cols = []; const params = [];
  for (const s of STATUSES) {
    const st = statusSql(s.value, now);
    cols.push(`SUM(CASE WHEN ${st.sql} THEN 1 ELSE 0 END) AS \`${s.value}\``);
    params.push(...st.params);
  }
  return { sql: cols.join(', '), params };
}

/** Merges case/spacing variants of free-text values ("FLAT", "Flat ") and keeps the most common spelling as label. */
function mergeText(rows, limit) {
  const map = new Map();
  for (const r of rows) {
    const label = cleanText(r.v);
    if (!label) continue;
    const key = label.toLowerCase();
    const e = map.get(key) ?? { value: label, label, count: 0, best: 0 };
    e.count += num(r.n);
    if (num(r.n) > e.best) { e.best = num(r.n); e.value = label; e.label = label; }
    map.set(key, e);
  }
  return [...map.values()].map(({ best, ...e }) => e).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

/** Sub-groups (e.g. residential = apartments + houses) that sit entirely inside a hub, other than the hub itself. */
function subgroupsOf(hubSlugs, hubCategory) {
  return Object.entries(CATEGORY_GROUPS)
    .filter(([key, g]) => key !== hubCategory && g.slugs.every((s) => hubSlugs.includes(s)))
    .map(([key, g]) => ({ slug: key, name: g.name, categories: [...g.slugs] }));
}

export function createCatalogService({ run = query, now = nowIST, filterOptions = getFilterOptions, placeholders = getPlaceholderImages, cache = cached, publicOnly = env.premiumAccessRequired } = {}) {
  async function catalog() {
    return cache('catalog', 5 * MIN, async () => {
      const t = now();
      const cat = categorySql();
      const sums = statusSums(t);
      const [rows, typeRows] = await Promise.all([
        run(`SELECT ${cat.sql} AS slug, COUNT(*) AS total, ${sums.sql}
               FROM auctions WHERE is_active = 1 GROUP BY slug`, [...cat.params, ...sums.params]),
        run(`SELECT ${cat.sql} AS slug, TRIM(property_type) AS v, COUNT(*) AS n
               FROM auctions WHERE is_active = 1 AND property_type IS NOT NULL AND TRIM(property_type) <> ''
              GROUP BY slug, v`, cat.params),
      ]);
      const counts = Object.fromEntries(rows.map((r) => [r.slug, r]));
      const typesBySlug = {};
      for (const r of typeRows) (typesBySlug[r.slug] ??= []).push(r);

      const category = (slug) => {
        const r = counts[slug] ?? {};
        const byStatus = Object.fromEntries(STATUSES.map((s) => [s.value, num(r[s.value])]));
        return {
          slug, name: nameOf[slug], count: num(r.total), ...byStatus,
          available: num(r.total) > 0,
          types: mergeText(typesBySlug[slug] ?? [], TYPES_PER_CATEGORY),
        };
      };
      const sum = (cats, key) => cats.reduce((a, c) => a + c[key], 0);
      const inHub = new Set();
      const hubs = HUBS.map((h) => {
        const slugs = categorySlugsFor(h.category);
        slugs.forEach((s) => inHub.add(s));
        const categories = slugs.map(category);
        return {
          slug: h.slug, name: h.name, category: h.category,
          count: sum(categories, 'count'), ...Object.fromEntries(STATUSES.map((s) => [s.value, sum(categories, s.value)])),
          available: categories.some((c) => c.available),
          categories,
          groups: subgroupsOf(slugs, h.category).map((g) => {
            const cs = g.categories.map(category);
            return { ...g, count: sum(cs, 'count'), upcoming: sum(cs, 'upcoming'), available: cs.some((c) => c.available) };
          }),
        };
      });
      // Categories outside every hub (today: "other"): listed so nothing is silently hidden.
      const otherCategories = ALL_CATEGORIES.map((c) => c.slug).filter((s) => !inHub.has(s)).map(category);
      const all = [...hubs.flatMap((h) => h.categories), ...otherCategories];
      return {
        hubs, otherCategories,
        totals: { count: sum(all, 'count'), ...Object.fromEntries(STATUSES.map((s) => [s.value, sum(all, s.value)])) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** The hub (or group) whose categories a category facet should list for the current selection. */
  function categoryScope(selected) {
    if (!selected) return undefined;
    if (CATEGORY_GROUPS[selected]) return selected;
    const hub = HUBS.find((h) => categorySlugsFor(h.category).includes(selected));
    return hub?.category === selected ? selected : hub?.category;
  }

  async function facets(f) {
    const key = `facets:${JSON.stringify(f)}`;
    return cache(key, 1 * MIN, async () => {
      const t = now();
      let cityVariants;
      if (f.city) {
        const { cities } = await filterOptions();
        cityVariants = cities.find((c) => c.value === canonicalCity(f.city))?.variants ?? [];
      }
      const ph = f.hasImage ? [...(await placeholders())] : [];
      const ctx = { now: t, cityVariants, placeholders: ph, mediaConfigured: Boolean(env.mediaBaseUrl), publicOnly };
      // The price range must not give away what a finished auction's reserve price was.
      const price = publicOnly ? publicPriceSql(t) : { sql: 'reserve_price', params: [] };
      // Each facet ignores its own filter, so every option shows how many results choosing it would give.
      const where = (over = {}) => buildListQuery({ ...f, ...over }, ctx);
      const full = where();
      const noStatus = where({ status: 'all' });
      const noCategory = where({ category: categoryScope(f.category) });
      const noCity = where({ city: undefined });
      const noBank = where({ bank: undefined });
      const noPossession = where({ possession: undefined });
      const noSubtype = where({ subtype: undefined });
      const cat = categorySql();
      const sub = residentialSubtypeSql();
      const sums = statusSums(t);

      const [[totals], statusRow, catRows, cityRows, bankRows, typeRows, posRows, subRows] = await Promise.all([
        run(`SELECT COUNT(*) AS total, MIN(${price.sql}) AS minPrice, MAX(${price.sql}) AS maxPrice FROM auctions WHERE ${full.where}`, [...price.params, ...price.params, ...full.params]),
        run(`SELECT COUNT(*) AS \`all\`, ${sums.sql} FROM auctions WHERE ${noStatus.where}`, [...sums.params, ...noStatus.params]),
        run(`SELECT ${cat.sql} AS slug, COUNT(*) AS n FROM auctions WHERE ${noCategory.where} GROUP BY slug`, [...cat.params, ...noCategory.params]),
        run(`SELECT TRIM(city_name) AS v, COUNT(*) AS n FROM auctions WHERE ${noCity.where} AND city_name IS NOT NULL AND TRIM(city_name) <> '' GROUP BY v`, noCity.params),
        run(`SELECT TRIM(bank_name) AS v, COUNT(*) AS n FROM auctions WHERE ${noBank.where} AND bank_name IS NOT NULL AND TRIM(bank_name) <> '' GROUP BY v`, noBank.params),
        run(`SELECT TRIM(property_type) AS v, COUNT(*) AS n FROM auctions WHERE ${full.where} AND property_type IS NOT NULL AND TRIM(property_type) <> '' GROUP BY v`, full.params),
        run(`SELECT possession AS v, COUNT(*) AS n FROM auctions WHERE ${noPossession.where} GROUP BY possession`, noPossession.params),
        run(`SELECT ${sub.sql} AS slug, COUNT(*) AS n FROM auctions WHERE ${noSubtype.where} GROUP BY slug`, [...sub.params, ...noSubtype.params]),
      ]);

      const cityMap = new Map();
      for (const r of cityRows) {
        const name = canonicalCity(r.v);
        if (!name) continue;
        const e = cityMap.get(name) ?? { value: name, label: name, count: 0 };
        e.count += num(r.n);
        cityMap.set(name, e);
      }
      const bankMap = new Map();
      for (const r of bankRows) {
        const label = cleanText(r.v);
        if (!label) continue;
        // `value` is the stored spelling the listings API filters on (TRIM(bank_name) = ?).
        const e = bankMap.get(label) ?? { value: r.v, label, count: 0 };
        e.count += num(r.n);
        bankMap.set(label, e);
      }
      const pos = { physical: 0, symbolic: 0 };
      for (const r of posRows) { const p = normalizePossession(r.v); if (p) pos[p] += num(r.n); }
      const byCount = (a, b) => b.count - a.count || a.label.localeCompare(b.label);
      const sr = statusRow[0] ?? {};
      const subCounts = Object.fromEntries(subRows.filter((r) => r.slug).map((r) => [r.slug, num(r.n)]));

      return {
        total: num(totals?.total),
        statuses: [...STATUSES.map((s) => ({ ...s, count: num(sr[s.value]) })), { value: 'all', label: 'All', count: num(sr.all) }],
        categories: catRows.map((r) => ({ value: r.slug, label: nameOf[r.slug] ?? r.slug, count: num(r.n) })).filter((c) => c.count > 0).sort(byCount),
        cities: [...cityMap.values()].sort(byCount),
        banks: [...bankMap.values()].sort(byCount),
        propertyTypes: mergeText(typeRows, TYPES_IN_FACETS),
        // All three residential subtypes, always in the same order (0 when none match the other filters).
        residentialSubtypes: RESIDENTIAL_SUBTYPES.map((t) => ({ value: t.slug, label: t.name, count: subCounts[t.slug] ?? 0 })),
        possession: Object.entries(pos).filter(([, n]) => n > 0).map(([value, count]) => ({ value, label: POSSESSION_LABELS[value], count })),
        price: { min: totals?.minPrice == null ? null : Number(totals.minPrice), max: totals?.maxPrice == null ? null : Number(totals.maxPrice) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  return { catalog, facets };
}
