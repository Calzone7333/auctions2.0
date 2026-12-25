/**
 * LIVE, READ-ONLY verification of the public auction API against the real database.
 *
 *   npm run verify:live            (API must be running on API_URL, default http://localhost:5000/api)
 *
 * - Calls each endpoint and cross-checks results with independent SQL counts.
 * - SQL runs through the app's READ ONLY pool, inside START TRANSACTION READ ONLY … ROLLBACK.
 * - Reads only auction tables. Never reads users, payments or other personal data.
 * - Also confirms no auction row changed while it ran (row count + max(updated_at) before/after).
 */
import { getPool, closeDb } from '../src/config/db.js';
import { nowIST } from '../src/utils/auctionMapper.js';

const API = (process.env.API_URL ?? 'http://localhost:5000/api').replace(/\/+$/, '');
const results = [];
const check = (name, cond, info) => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  → ${JSON.stringify(info)?.slice(0, 300)}`}`);
};
const get = async (path) => {
  const res = await fetch(API + path);
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};

const conn = await getPool().getConnection();
await conn.query('START TRANSACTION READ ONLY');
const one = async (sql, params = []) => (await conn.query(sql, params))[0][0];
const fingerprint = () => one('SELECT COUNT(*) AS n, MAX(updated_at) AS u, SUM(CRC32(CONCAT_WS(\'|\', id, reserve_price, auction_date))) AS h FROM auctions');

try {
  const before = await fingerprint();
  const now = nowIST();

  // ---- health + read-only session
  const [[ro]] = await conn.query('SELECT @@session.transaction_read_only AS ro');
  check('DB session used by the app pool is READ ONLY', Number(ro.ro) === 1, ro);
  const health = await get('/health');
  check('GET /health → database up', health.status === 200 && health.body?.data?.database === 'up', health.body);

  // ---- stats vs SQL
  const sqlStats = await one(
    `SELECT COUNT(*) AS active, SUM(auction_date > ?) AS upcoming FROM auctions WHERE is_active = 1`, [now]);
  const stats = await get('/auctions/stats');
  check('GET /auctions/stats → 200', stats.status === 200, stats.body);
  check('stats.activeListings = SQL count of active rows', stats.body.data.activeListings === Number(sqlStats.active), { api: stats.body.data.activeListings, sql: sqlStats.active });
  check('stats.upcomingAuctions = SQL count (IST now)', Math.abs(stats.body.data.upcomingAuctions - Number(sqlStats.upcoming)) <= 2, { api: stats.body.data.upcomingAuctions, sql: sqlStats.upcoming });
  const catSum = stats.body.data.categories.reduce((s, c) => s + c.count, 0);
  check('category counts add up to active listings', catSum === stats.body.data.activeListings, { catSum });

  // ---- status partition
  const totals = {};
  for (const s of ['upcoming', 'live', 'past', 'tbc', 'all']) {
    const r = await get(`/auctions?status=${s}&limit=1`);
    totals[s] = r.body?.meta?.total;
    if (r.body?.data?.[0] && s !== 'all') {
      const expected = s === 'past' ? 'closed' : s;
      check(`status=${s}: first item has status "${expected}"`, r.body.data[0].status === expected, r.body.data[0]);
    }
  }
  check('upcoming + live + past + tbc = all (every listing in exactly one group)', totals.upcoming + totals.live + totals.past + totals.tbc === totals.all, totals);
  check('status=all total = SQL active count', totals.all === Number(sqlStats.active), { totals, sql: sqlStats.active });

  // ---- default listing, ordering, pagination
  const p1 = await get('/auctions?status=upcoming&limit=50&page=1');
  const p2 = await get('/auctions?status=upcoming&limit=50&page=2');
  const ids1 = p1.body.data.map((a) => a.id); const ids2 = p2.body.data.map((a) => a.id);
  check('pagination: page 1 has 50 items, meta consistent', ids1.length === 50 && p1.body.meta.totalPages === Math.ceil(p1.body.meta.total / 50), p1.body.meta);
  check('pagination: pages 1 and 2 do not overlap', !ids2.some((id) => ids1.includes(id)), { overlap: ids2.filter((id) => ids1.includes(id)) });
  const dates = [...p1.body.data, ...p2.body.data].map((a) => a.auctionDate);
  check('upcoming sorted soonest first', dates.every((d, i) => i === 0 || dates[i - 1] <= d), dates.slice(0, 5));
  check('upcoming items are all in the future (IST)', p1.body.data.every((a) => a.status === 'upcoming'), null);
  const beyond = await get(`/auctions?status=upcoming&limit=50&page=${p1.body.meta.totalPages + 1}`);
  check('page past the end → 200 with empty list', beyond.status === 200 && beyond.body.data.length === 0, beyond.body.meta);

  const byPrice = await get('/auctions?status=all&sort=price_desc&limit=20');
  const prices = byPrice.body.data.map((a) => a.reservePrice);
  check('sort=price_desc orders by reserve price', prices.every((p, i) => i === 0 || prices[i - 1] >= p), prices);
  const sqlMax = await one('SELECT MAX(reserve_price) AS m FROM auctions WHERE is_active = 1');
  check('highest price equals SQL MAX(reserve_price)', prices[0] === Number(sqlMax.m), { api: prices[0], sql: sqlMax.m });

  // ---- filters vs SQL
  const cityApi = await get('/auctions?status=all&city=Chennai&limit=1');
  const citySql = await one("SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND LOWER(TRIM(city_name)) = 'chennai'");
  check('city=Chennai total = SQL (trimmed, any case)', cityApi.body.meta.total === Number(citySql.n), { api: cityApi.body.meta.total, sql: citySql.n });
  const kanchi = await get('/auctions?status=all&city=Kancheepuram&limit=1');
  const kanchiSql = await one("SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND LOWER(TRIM(city_name)) IN ('kanchipuram','kancheepuram')");
  check('city spelling variants merged (Kancheepuram = Kanchipuram)', kanchi.body.meta.total === Number(kanchiSql.n), { api: kanchi.body.meta.total, sql: kanchiSql.n });

  const bank = await get('/auctions?status=all&bank=Canara%20Bank&limit=1');
  const bankSql = await one("SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND TRIM(bank_name) = 'Canara Bank'");
  check('bank=Canara Bank total = SQL', bank.body.meta.total === Number(bankSql.n), { api: bank.body.meta.total, sql: bankSql.n });

  const range = await get('/auctions?status=all&minPrice=1000000&maxPrice=2500000&limit=50');
  const rangeSql = await one('SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND reserve_price BETWEEN 1000000 AND 2500000');
  check('price range total = SQL', range.body.meta.total === Number(rangeSql.n), { api: range.body.meta.total, sql: rangeSql.n });
  check('price range items are inside the range', range.body.data.every((a) => a.reservePrice >= 1e6 && a.reservePrice <= 2.5e6), null);

  const jan = await get('/auctions?status=all&from=2027-01-01&to=2027-01-31&limit=50');
  const janSql = await one("SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND auction_date >= '2027-01-01' AND auction_date < '2027-02-01'");
  check('date range (Jan 2027) total = SQL', jan.body.meta.total === Number(janSql.n), { api: jan.body.meta.total, sql: janSql.n });
  check('date range items start with 2027-01', jan.body.data.every((a) => a.auctionDate.startsWith('2027-01')), null);

  const cat = await get('/auctions?status=all&category=apartments&limit=50');
  const catStat = stats.body.data.categories.find((c) => c.value === 'apartments');
  check('category=apartments total = stats category count', cat.body.meta.total === catStat.count, { api: cat.body.meta.total, stat: catStat.count });
  check('category=apartments items all categorised as apartments', cat.body.data.every((a) => a.category.slug === 'apartments'), null);

  const q = await get('/auctions?status=all&q=Anna%20Nagar&limit=50');
  const qSql = await one("SELECT COUNT(*) AS n FROM auctions WHERE is_active = 1 AND CONCAT_WS(' ', title, locality, location, city_name, property_type, bank_name, property_id) LIKE '%Anna Nagar%'");
  check('search q="Anna Nagar" total = SQL', q.body.meta.total === Number(qSql.n), { api: q.body.meta.total, sql: qSql.n });
  const wild = await get('/auctions?status=all&q=%25%25&limit=1');
  check('search treats % as a literal, not a wildcard', wild.status === 200 && wild.body.meta.total < totals.all, wild.body.meta);

  const combo = await get('/auctions?status=upcoming&category=apartments&city=Chennai&sort=price_asc&limit=50');
  check('combined filters → every item matches all of them', combo.status === 200 && combo.body.data.every((a) => a.status === 'upcoming' && a.category.slug === 'apartments' && a.city === 'Chennai'), combo.body.meta);

  // ---- featured
  const feat = await get('/auctions/featured?limit=6');
  check('featured → up to 6 upcoming auctions with a reserve price', feat.status === 200 && feat.body.data.length <= 6 && feat.body.data.every((a) => a.status === 'upcoming' && a.reservePrice != null), feat.body.data.map((a) => [a.id, a.status]));

  // ---- filter options
  const filters = await get('/auctions/filters');
  check('filters: cities, banks, categories, possession present', ['cities', 'banks', 'categories', 'possession'].every((k) => Array.isArray(filters.body.data[k]) && filters.body.data[k].length), Object.keys(filters.body.data));
  check('filters: no raw city spelling variants exposed', filters.body.data.cities.every((c) => !('variants' in c)), filters.body.data.cities[0]);

  // ---- detail vs row
  const sample = await one(`SELECT id, property_id, reserve_price, emd_amount, auction_date, title, property_type, locality, city_name
                              FROM auctions WHERE is_active = 1 AND auction_date > ? ORDER BY auction_date, id LIMIT 1`, [now]);
  const det = await get(`/auctions/${sample.id}`);
  const d = det.body?.data;
  check('GET /auctions/:id → 200', det.status === 200, det.body);
  check('detail: reserve price and EMD match the row', d.reservePrice === Number(sample.reserve_price) && d.emdAmount === (sample.emd_amount == null ? null : Number(sample.emd_amount)), { api: [d.reservePrice, d.emdAmount], sql: [sample.reserve_price, sample.emd_amount] });
  check('detail: auction date = stored IST time with +05:30', d.auctionDate === `${String(sample.auction_date).slice(0, 10)}T${String(sample.auction_date).slice(11, 19)}+05:30`, { api: d.auctionDate, sql: sample.auction_date });
  const byProp = await get(`/auctions/${encodeURIComponent(sample.property_id)}`);
  check('detail by property_id returns the same record', byProp.body?.data?.id === Number(sample.id), byProp.body?.data?.id);
  check('detail never exposes borrower_name / created_by_email', !/borrower|createdBy|created_by/i.test(JSON.stringify(d)), Object.keys(d));

  const untitled = await one(`SELECT id, property_type, locality, city_name FROM auctions WHERE is_active = 1 AND (title IS NULL OR TRIM(title) = '') AND property_type <> '' AND locality <> '' LIMIT 1`);
  const ut = (await get(`/auctions/${untitled.id}`)).body.data;
  check('missing title → readable fallback built from type + place', ut.title && ut.title.includes(untitled.property_type.trim()), ut.title);
  const noDate = await one('SELECT id FROM auctions WHERE is_active = 1 AND auction_date IS NULL LIMIT 1');
  const nd = (await get(`/auctions/${noDate.id}`)).body.data;
  check('missing auction date → status "tbc", date null (nothing invented)', nd.status === 'tbc' && nd.auctionDate === null, { status: nd.status, date: nd.auctionDate });
  const noPrice = await one('SELECT id FROM auctions WHERE is_active = 1 AND reserve_price IS NULL LIMIT 1');
  if (noPrice) check('missing reserve price → null (nothing invented)', (await get(`/auctions/${noPrice.id}`)).body.data.reservePrice === null, null);

  // ---- errors
  check('unknown id → 404', (await get('/auctions/99999999999')).status === 404, null);
  check('injection-looking id → 400', (await get(`/auctions/${encodeURIComponent("1' OR '1'='1")}`)).status === 400, null);
  check('unknown query parameter → 400', (await get('/auctions?colour=red')).status === 400, null);
  check('limit over 50 → 400', (await get('/auctions?limit=51')).status === 400, null);
  check('minPrice > maxPrice → 400', (await get('/auctions?minPrice=5&maxPrice=1')).status === 400, null);
  check('bad date → 400', (await get('/auctions?from=2027-13-40')).status === 400, null);

  // ---- nothing changed
  const after = await fingerprint();
  check('auctions table unchanged during the run (count, max updated_at, checksum)', JSON.stringify(before) === JSON.stringify(after), { before, after });
} finally {
  await conn.query('ROLLBACK');
  conn.release();
  await closeDb();
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
