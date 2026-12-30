import { withSignedNotices } from '../media/signedUploads.js';
import { ApiError } from '../utils/ApiError.js';
import { cached } from '../utils/cache.js';
import { CATEGORY_SLUGS, canonicalCity, categoryName, cleanText, istToIso, nowIST, toCard, toDetail } from '../utils/auctionMapper.js';
import { CATEGORY_LIST } from './admin.queries.js';

const MIN = 60_000;
const num = (v) => Number(v ?? 0);
/**
 * MySQL BIT(1) columns (auctions.is_active, blogs.is_featured) arrive from mysql2 as a 1-byte Buffer, and Number(buffer)
 * is NaN. Numbers (CAST(... AS UNSIGNED), SUM, comparisons) and booleans are accepted too.
 */
export const bitOn = (v) => (Buffer.isBuffer(v) ? v.length > 0 && v[v.length - 1] === 1 : v === true || Number(v) === 1);
const STATUS_ORDER = ['upcoming', 'live', 'closed', 'tbc'];
export const STATUS_LABELS = { upcoming: 'Upcoming', live: 'Live', closed: 'Completed', tbc: 'Date to be confirmed' };
/** Codes MySQL returns when the restricted account lacks a grant: the directory is then unavailable, not broken. */
const GRANT_ERRORS = new Set(['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE']);

/** Shifts an Indian local YYYY-MM-DD by whole months and returns the first day of that month. */
const monthStart = (ymd, delta) => {
  const d = new Date(`${ymd.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 10);
};
const monthEnd = (ymd, delta) => {
  const d = new Date(`${monthStart(ymd, delta + 1)}T00:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};

const LABELERS = {
  bank: (g) => cleanText(g),
  city: (g) => canonicalCity(g),
  category: (g) => g,
  month: (g) => g,
  status: (g) => g,
};

/**
 * Merges raw grouped rows whose cleaned key is the same (e.g. "Chennai " and "chennai"), and shapes them for the API.
 * Rows with no key (no bank / no city / no date) are returned separately as `unassigned`.
 */
export function mergeGroups(rows, groupBy) {
  const label = LABELERS[groupBy];
  const map = new Map();
  let unassigned = null;
  for (const r of rows) {
    const key = r.g == null ? null : label(r.g);
    const base = key == null ? (unassigned ??= blank(null)) : (map.get(key) ?? map.set(key, blank(key)).get(key));
    base.total += num(r.total); base.upcoming += num(r.upcoming); base.live += num(r.live);
    base.completed += num(r.completed); base.tbc += num(r.tbc); base.inactive += num(r.inactive);
    base.reserveTotal += num(r.reserve);
    const next = istToIso(r.nextAuction).iso;
    if (next && (!base.nextAuction || next < base.nextAuction)) base.nextAuction = next;
  }
  const items = [...map.values()].map((x) => ({ ...x, label: displayLabel(groupBy, x.key) }));
  if (groupBy === 'status') items.sort((a, b) => STATUS_ORDER.indexOf(a.key) - STATUS_ORDER.indexOf(b.key));
  else if (groupBy === 'month') items.sort((a, b) => a.key.localeCompare(b.key));
  else items.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  return { items, unassigned: unassigned && unassigned.total ? { ...unassigned, label: 'Not specified' } : null };
}
const blank = (key) => ({ key, total: 0, upcoming: 0, live: 0, completed: 0, tbc: 0, inactive: 0, reserveTotal: 0, nextAuction: null });
const displayLabel = (groupBy, key) => {
  if (groupBy === 'status') return STATUS_LABELS[key] ?? key;
  if (groupBy === 'category') return categoryName(key) ?? 'Other';
  return key;
};

const sumRows = (items) => items.reduce((t, r) => {
  for (const k of ['total', 'upcoming', 'live', 'completed', 'tbc', 'inactive', 'reserveTotal']) t[k] += r[k];
  return t;
}, blank('total'));

const toRow = (r, now) => {
  const { image, ...card } = toCard(r, { now, placeholders: new Set() });
  return { ...card, listed: bitOn(r.is_active), createdAt: istToIso(r.created_at).iso, updatedAt: istToIso(r.updated_at).iso };
};

/**
 * Admin business rules. Read-only: no method writes anything.
 * @param deps.auctions        createAdminAuctionRepository(query)
 * @param deps.users           createAdminUserRepository(getAuthPool)
 * @param deps.cfg             readAdminConfig()
 * @param deps.getCityVariants (city) => Promise<string[]> raw spellings for a canonical city
 * @param deps.getPlaceholders () => Promise<Set<string>> generic placeholder image paths
 * @param deps.now             () => IST "YYYY-MM-DD HH:MM:SS" (injectable for tests)
 */
export function createAdminService({ auctions, users, cfg, getCityVariants = async () => [], getPlaceholders = async () => new Set(), now = nowIST, cache = cached }) {
  const report = (groupBy, range = {}) =>
    cache(`admin:report:${groupBy}:${range.from ?? ''}:${range.to ?? ''}`, 2 * MIN, async () => mergeGroups(await auctions.groupReport(groupBy, range, now()), groupBy));

  function assertDirectory() {
    if (!cfg.userDirectoryApproved) {
      throw ApiError.unavailable("The user directory isn't enabled. It needs the owner's approval (ADMIN_USER_DIRECTORY_APPROVED).", 'ADMIN_USERS_UNAVAILABLE');
    }
  }
  const directory = async (fn) => {
    assertDirectory();
    try {
      return await fn();
    } catch (e) {
      if (GRANT_ERRORS.has(e.code)) {
        throw ApiError.unavailable("The user directory can't be read: the AuctionHub database account is missing a permission (see backend/docs/admin-panel.md).", 'ADMIN_USERS_UNAVAILABLE');
      }
      throw e;
    }
  };

  /**
   * Aggregate, non-personal account counts (owner decision 25 Dec 2026: counts are fine; names, emails and phone
   * numbers are not). So this does NOT depend on ADMIN_USER_DIRECTORY_APPROVED. It selects COUNT/SUM/month buckets
   * only, never a name, email or phone. A failure here never breaks the auction figures on the dashboard.
   */
  async function userStats() {
    try {
      const s = await users.stats();
      return {
        available: true,
        total: num(s.total), admins: num(s.admins), premium: num(s.premium), blocked: num(s.blocked), newLast30Days: num(s.newLast30Days),
        registrations: s.months.map((m) => ({ month: m.month, count: num(m.n) })),
      };
    } catch (e) {
      if (GRANT_ERRORS.has(e.code)) return { available: false, reason: 'the AuctionHub database account is missing a permission' };
      return { available: false, reason: 'user counts could not be loaded' };
    }
  }

  return {
    /** Non-personal account counts on their own (the Users page shows them even while the directory is off). */
    userStats,

    async dashboard(range = {}) {
      const today = now().slice(0, 10);
      // Trend: the requested range, or by default the last 12 months plus the next 2 (auctions are scheduled ahead).
      const trendRange = range.from || range.to ? range : { from: monthStart(today, -11), to: monthEnd(today, 2) };
      const [overview, banksAll, categoriesAll, status, banks, cities, trend, recent, usersSummary] = await Promise.all([
        cache('admin:overview', MIN, () => auctions.overview(now())),
        report('bank'),
        report('category'),
        report('status', range),
        report('bank', range),
        report('city', range),
        report('month', trendRange),
        cache('admin:recent', MIN, () => auctions.recentActivity(8)),
        userStats(),
      ]);
      const n = now();
      return {
        range: { from: range.from ?? null, to: range.to ?? null },
        totals: {
          auctions: num(overview.total),
          inactive: num(overview.inactive),
          upcoming: num(overview.upcoming),
          live: num(overview.live),
          completed: num(overview.completed),
          dateTbc: num(overview.tbc),
          banks: banksAll.items.length,
          withoutBank: num(overview.unassignedBank),
          categories: categoriesAll.items.filter((c) => c.total > 0).length,
          categoriesTotal: CATEGORY_SLUGS.length, // every defined category (utils/auctionMapper.js), used or not
        },
        statusDistribution: status.items.map(({ key, label, total }) => ({ key, label, count: total })),
        topBanks: banks.items.slice(0, 8).map(({ key, label, total, upcoming }) => ({ key, label, total, upcoming })),
        topCities: cities.items.slice(0, 8).map(({ key, label, total, upcoming }) => ({ key, label, total, upcoming })),
        trend: { range: trendRange, months: fillMonths(trendRange, trend.items) },
        recentActivity: recent.map((r) => toRow(r, n)),
        users: usersSummary,
        generatedAt: new Date().toISOString(),
      };
    },

    async listAuctions(filters) {
      const cityVariants = filters.city ? await getCityVariants(filters.city) : undefined;
      const n = now();
      const { rows, total } = await auctions.list(filters, { now: n, cityVariants });
      return {
        items: rows.map((r) => toRow(r, n)),
        meta: { page: filters.page, limit: filters.limit, total, totalPages: Math.max(1, Math.ceil(total / filters.limit)), sort: filters.sort, order: filters.order ?? null },
      };
    },

    /** Full record for staff, including unlisted rows and the bank contact text the public site may withhold (D4). */
    async getAuction(id) {
      const found = await auctions.findById(id);
      if (!found) throw ApiError.notFound('Auction not found');
      const detail = toDetail(found.row, { images: found.images, notices: found.notices, placeholders: await getPlaceholders(), now: now() });
      // Staff may open the notices: the route has checked the admin session and permission.
      return { ...withSignedNotices(detail), listed: bitOn(found.row.is_active), createdAt: istToIso(found.row.created_at).iso };
    },

    async banks({ q, sort, order, page, limit }) {
      const { items, unassigned } = await report('bank');
      const needle = q?.toLowerCase();
      const filtered = needle ? items.filter((b) => b.label.toLowerCase().includes(needle)) : items;
      const key = { name: 'label', total: 'total', upcoming: 'upcoming', reserve: 'reserveTotal' }[sort];
      const dir = (order ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
      const sorted = [...filtered].sort((a, b) => (key === 'label' ? a.label.localeCompare(b.label) : a[key] - b[key]) * dir || a.label.localeCompare(b.label));
      const start = (page - 1) * limit;
      return {
        items: sorted.slice(start, start + limit),
        meta: {
          page, limit, total: sorted.length, totalPages: Math.max(1, Math.ceil(sorted.length / limit)),
          banks: items.length, withoutBank: unassigned?.total ?? 0,
        },
      };
    },

    async categories() {
      const [{ items }, types] = await Promise.all([
        report('category'),
        cache('admin:categoryTypes', 5 * MIN, () => auctions.categoryTypes()),
      ]);
      const byCat = new Map();
      for (const t of types) {
        const list = byCat.get(t.slug) ?? byCat.set(t.slug, []).get(t.slug);
        list.push({ type: cleanText(t.t) ?? t.t, count: num(t.n) });
      }
      const counts = new Map(items.map((c) => [c.key, c]));
      return CATEGORY_LIST.map(({ slug, name }) => {
        const c = counts.get(slug) ?? blank(slug);
        const list = (byCat.get(slug) ?? []).sort((a, b) => b.count - a.count);
        return {
          slug, name,
          total: c.total, upcoming: c.upcoming, live: c.live, completed: c.completed, tbc: c.tbc, reserveTotal: c.reserveTotal,
          propertyTypes: list.length, topPropertyTypes: list.slice(0, 8),
        };
      }).sort((a, b) => b.total - a.total);
    },

    async report({ groupBy, from, to }) {
      const { items: rows, unassigned } = await report(groupBy, { from, to });
      return {
        groupBy, range: { from: from ?? null, to: to ?? null },
        rows, unassigned, totals: sumRows([...rows, ...(unassigned ? [unassigned] : [])]),
        generatedAt: new Date().toISOString(),
      };
    },

    listUsers: (filters) => directory(async () => {
      const { rows, total } = await users.list(filters);
      return {
        items: rows.map(toAdminUser),
        meta: { page: filters.page, limit: filters.limit, total, totalPages: Math.max(1, Math.ceil(total / filters.limit)) },
      };
    }),

    getUser: (id) => directory(async () => {
      const u = await users.findById(id);
      if (!u) throw ApiError.notFound('User not found');
      return { ...toAdminUser(u), phone: u.phone ?? null, updatedAt: u.updatedAt ?? null, savedAuctions: u.savedAuctions, activeSessions: u.activeSessions };
    }),
  };
}

/** Whitelisted user fields for the admin panel. Anything not listed here can't reach the browser. */
export const toAdminUser = (u) => ({
  id: Number(u.id),
  fullName: u.fullName ?? null,
  email: u.email,
  role: u.role ?? 'USER',
  accountType: u.accountType ?? 'FREE',
  planExpiry: u.planExpiry ?? null,
  status: Number(u.blocked) === 1 ? 'blocked' : Number(u.locked) === 1 ? 'locked' : 'active',
  emailVerified: Number(u.emailVerified) === 1,
  createdAt: u.createdAt ?? null,
});

/** One entry per month in the range, so a chart shows gaps as zero instead of skipping them. */
export function fillMonths({ from, to }, items) {
  if (!from || !to) return items.map(({ key, total, upcoming, completed }) => ({ month: key, total, upcoming, completed }));
  const byKey = new Map(items.map((i) => [i.key, i]));
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 120; m = monthStart(`${m}-01`, 1).slice(0, 7)) {
    const i = byKey.get(m);
    out.push({ month: m, total: i?.total ?? 0, upcoming: i?.upcoming ?? 0, completed: i?.completed ?? 0 });
  }
  return out;
}
