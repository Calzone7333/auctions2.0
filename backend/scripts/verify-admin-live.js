/**
 * LIVE, READ-ONLY verification of the admin panel's auction queries against the real database.
 *
 *   node --env-file-if-exists=.env scripts/verify-admin-live.js
 *
 * - Calls the admin service directly (no HTTP, no sign-in) with the app's READ ONLY pool, and cross-checks the
 *   figures with independent SQL counts.
 * - Reads auction tables only. Never touches `users` (the user directory needs approval and the restricted account).
 * - Prints counts and labels only (bank, city and category names), no personal data.
 * - Confirms no auction row changed while it ran.
 */
import { query, closeDb } from '../src/config/db.js';
import { createAdminAuctionRepository } from '../src/admin/admin.repository.js';
import { createAdminService } from '../src/admin/admin.service.js';
import { auctionListSchema, bankListSchema } from '../src/admin/admin.schemas.js';
import { getFilterOptions, getPlaceholderImages } from '../src/services/auction.service.js';
import { canonicalCity, nowIST } from '../src/utils/auctionMapper.js';

const results = [];
const check = (name, cond, info) => {
  results.push(!!cond);
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  → ${JSON.stringify(info)?.slice(0, 300)}`}`);
};
const one = async (sql, params = []) => (await query(sql, params))[0];
const fingerprint = () => one("SELECT COUNT(*) AS n, MAX(updated_at) AS u, SUM(CRC32(CONCAT_WS('|', id, reserve_price, auction_date, is_active))) AS h FROM auctions");

const service = createAdminService({
  cfg: { userDirectoryApproved: false },
  auctions: createAdminAuctionRepository(query),
  users: {},
  getCityVariants: async (c) => (await getFilterOptions()).cities.find((x) => x.value === canonicalCity(c))?.variants ?? [],
  getPlaceholders: getPlaceholderImages,
});

try {
  const before = await fingerprint();
  const ro = await one('SELECT @@session.transaction_read_only AS ro');
  check('app pool session is READ ONLY', Number(ro.ro) === 1, ro);
  const now = nowIST();

  const t0 = Date.now();
  const d = await service.dashboard({});
  console.log(`      dashboard built in ${Date.now() - t0} ms`);
  const sql = await one('SELECT COUNT(*) AS total, SUM(is_active = 0) AS inactive, SUM(auction_date > ?) AS upcoming, SUM(auction_date IS NULL) AS tbc FROM auctions', [now]);
  check('total auctions = COUNT(*)', d.totals.auctions === Number(sql.total), { api: d.totals.auctions, sql: sql.total });
  check('inactive = SUM(is_active = 0)', d.totals.inactive === Number(sql.inactive), { api: d.totals.inactive, sql: sql.inactive });
  check('upcoming = auction_date > now', d.totals.upcoming === Number(sql.upcoming), { api: d.totals.upcoming, sql: sql.upcoming });
  check('date TBC = auction_date IS NULL', d.totals.dateTbc === Number(sql.tbc), { api: d.totals.dateTbc, sql: sql.tbc });
  check('upcoming + live + completed + TBC = total', d.totals.upcoming + d.totals.live + d.totals.completed + d.totals.dateTbc === d.totals.auctions, d.totals);
  check('status distribution sums to total', d.statusDistribution.reduce((s, x) => s + x.count, 0) === d.totals.auctions, d.statusDistribution);
  const noBank = await one("SELECT COUNT(*) AS n FROM auctions WHERE bank_name IS NULL OR TRIM(bank_name) = ''");
  check('auctions without a bank = SQL count', d.totals.withoutBank === Number(noBank.n), { api: d.totals.withoutBank, sql: noBank.n });
  check('trend has 14 months by default', d.trend.months.length === 14, d.trend.range);
  check('recent activity has rows, newest update first', d.recentActivity.length > 0 && d.recentActivity.every((r, i, a) => !i || a[i - 1].updatedAt >= r.updatedAt));
  check('script reads no users data (user counts not loaded here)', d.users.available === false);
  console.log(`      totals: ${JSON.stringify(d.totals)}`);
  console.log(`      top banks: ${d.topBanks.slice(0, 3).map((b) => `${b.label} (${b.total})`).join(', ')}`);
  console.log(`      top cities: ${d.topCities.slice(0, 3).map((c) => `${c.label} (${c.total})`).join(', ')}`);

  const banks = await service.banks(bankListSchema.parse({ limit: 100 }));
  const bankSum = banks.items.reduce((s, b) => s + b.total, 0) + (banks.meta.total > 100 ? NaN : 0);
  const withBank = await one("SELECT COUNT(*) AS n FROM auctions WHERE bank_name IS NOT NULL AND TRIM(bank_name) <> ''");
  if (banks.meta.total <= 100) check('bank totals sum to auctions with a bank', bankSum === Number(withBank.n), { bankSum, sql: withBank.n });
  else {
    const all = await service.banks({ page: 1, limit: 100000, sort: 'total' });
    check('bank totals sum to auctions with a bank', all.items.reduce((s, b) => s + b.total, 0) === Number(withBank.n));
  }
  console.log(`      banks: ${banks.meta.banks} distinct, ${banks.meta.withoutBank} auctions without a bank`);

  const cats = await service.categories();
  check('8 categories, counts sum to total', cats.length === 8 && cats.reduce((s, c) => s + c.total, 0) === d.totals.auctions, cats.map((c) => [c.slug, c.total]));

  for (const g of ['city', 'category', 'month', 'status']) {
    const r = await service.report({ groupBy: g, from: '2026-01-01', to: '2026-12-31' });
    const inRange = await one("SELECT COUNT(*) AS n FROM auctions WHERE auction_date >= '2026-01-01 00:00:00' AND auction_date <= '2026-12-31 23:59:59.999999'");
    check(`report by ${g} (2026) totals = SQL count in range`, r.totals.total === Number(inRange.n), { api: r.totals.total, sql: inRange.n });
  }

  const list = await service.listAuctions(auctionListSchema.parse({ status: 'upcoming', sort: 'auctionDate', order: 'asc', limit: 10 }));
  check('auction list: upcoming count matches', list.meta.total === Number(sql.upcoming), { api: list.meta.total, sql: sql.upcoming });
  check('auction list: sorted by date ascending, all upcoming', list.items.every((a, i, arr) => a.status === 'upcoming' && (!i || arr[i - 1].auctionDate <= a.auctionDate)));
  const searched = await service.listAuctions(auctionListSchema.parse({ q: 'chennai', limit: 5 }));
  check('auction search returns results', searched.meta.total > 0, searched.meta);

  if (list.items[0]) {
    const detail = await service.getAuction(String(list.items[0].id));
    check('auction details load by id', detail.id === list.items[0].id && Array.isArray(detail.documents));
  }

  const after = await fingerprint();
  check('no auction row changed during the run', JSON.stringify(before) === JSON.stringify(after), { before, after });
} catch (e) {
  check('run completed without error', false, { code: e.code, message: e.message });
} finally {
  await closeDb();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
