// /api/catalog and /api/pricing: catalogue shaping, facet scoping, pricing source shaping. No database here;
// counts against real MySQL are checked in tests/admin.persistence.e2e.test.js and were verified read-only on live data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createCatalogService, HUBS } from '../src/catalog/catalog.service.js';
import { createCatalogRouter, createPricingRouter } from '../src/catalog/catalog.routes.js';
import { createPricingSource, discountPercent, invalidatePricing, loadPricing, loadPublicPlans, pricingApproved, toPublicPricing } from '../src/pricing/pricing.config.js';
import { readFileSync, readdirSync } from 'node:fs';
import { CATEGORY_GROUPS, CATEGORY_SLUGS } from '../src/utils/auctionMapper.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const noCache = (_k, _ttl, fn) => fn();
const NOW = () => '2026-12-26 10:00:00';

/** Fake query runner: answers by recognising each statement. */
function fakeRun({ counts = {}, types = [] } = {}) {
  const seen = [];
  const run = async (sql, params) => {
    seen.push({ sql, params });
    if (/TRIM\(property_type\) AS v, COUNT/.test(sql) && /GROUP BY slug, v/.test(sql)) return types;
    if (/COUNT\(\*\) AS total, SUM/.test(sql)) return Object.entries(counts).map(([slug, c]) => ({ slug, total: c.total, upcoming: c.upcoming ?? 0, live: 0, past: c.past ?? 0, tbc: 0 }));
    return [];
  };
  return { run, seen };
}

describe('catalog', () => {
  test('hubs come from the shared category rules, with counts, availability and sub-groups', async () => {
    const { run } = fakeRun({
      counts: { apartments: { total: 10, upcoming: 4 }, houses: { total: 5 }, machinery: { total: 3, past: 3 }, other: { total: 2 } },
      types: [{ slug: 'machinery', v: 'Plant & Machinery', n: 2 }, { slug: 'machinery', v: 'plant & machinery ', n: 1 }, { slug: 'apartments', v: 'Flat', n: 10 }],
    });
    const c = await createCatalogService({ run, now: NOW, cache: noCache }).catalog();
    assert.deepEqual(c.hubs.map((h) => h.slug), HUBS.map((h) => h.slug));
    const property = c.hubs[0];
    assert.equal(property.count, 15);
    assert.equal(property.upcoming, 4);
    assert.deepEqual(property.categories.map((x) => x.slug), CATEGORY_GROUPS.property.slugs);
    assert.equal(property.categories.find((x) => x.slug === 'land').available, false, 'no rows → unavailable, still listed');
    assert.deepEqual(property.groups.map((g) => [g.slug, g.count]), [['residential', 15]]);
    const mv = c.hubs[1];
    assert.equal(mv.available, true);
    assert.deepEqual(mv.categories.find((x) => x.slug === 'machinery').types, [{ value: 'Plant & Machinery', label: 'Plant & Machinery', count: 3 }], 'spelling variants merged');
    assert.equal(c.hubs[2].available, false, 'gold with no rows is reported unavailable');
    assert.deepEqual(c.otherCategories.map((x) => [x.slug, x.count]), [['other', 2]]);
    assert.equal(c.totals.count, 20);
    // Every category the site knows appears exactly once.
    const all = [...c.hubs.flatMap((h) => h.categories), ...c.otherCategories].map((x) => x.slug).sort();
    assert.deepEqual(all, [...CATEGORY_SLUGS].sort());
  });

  test('facets: each dimension ignores its own filter; category options stay inside the selected hub', async () => {
    const { run, seen } = fakeRun();
    const svc = createCatalogService({ run, now: NOW, cache: noCache, filterOptions: async () => ({ cities: [{ value: 'Chennai', variants: ['Chennai', 'chennai '] }] }) });
    await svc.facets({ status: 'upcoming', category: 'machinery', city: 'Chennai', bank: 'SBI' });
    const sqlFor = (re) => seen.find((s) => re.test(s.sql));
    const cities = sqlFor(/TRIM\(city_name\) AS v/);
    const hasCity = (q) => q.params.some((p) => Array.isArray(p) && p.includes('chennai '));
    assert.equal(hasCity(cities), false, 'city facet ignores the city filter');
    assert.equal(hasCity(sqlFor(/TRIM\(bank_name\) AS v/)), true, 'other facets keep it');
    assert.ok(cities.params.includes('SBI'), 'but keeps the bank filter');
    const cats = sqlFor(/AS slug, COUNT\(\*\) AS n/);
    assert.ok(cats.params.some((p) => Array.isArray(p) && p.includes('vehicles') && p.includes('machinery')), 'category facet scoped to the Machinery & Vehicles hub');
    const statuses = sqlFor(/COUNT\(\*\) AS `all`/);
    assert.ok(!/auction_date > \?\) AND/.test(statuses.sql.split('WHERE')[1] ?? ''), 'status facet ignores the status filter');
  });

  // The subtype facet selects the subtype expression itself (other queries may only filter on it).
  const isSubtypeFacet = (sql) => /^SELECT \(CASE \(CASE /.test(sql.trim());
  test('facets: residential subtype counts keep every other filter but ignore the subtype choice', async () => {
    const { run: base, seen } = fakeRun();
    const run = async (sql, params) => (isSubtypeFacet(sql)
      ? (seen.push({ sql, params }), [{ slug: 'apartment', n: 54 }, { slug: null, n: 900 }])
      : base(sql, params));
    const svc = createCatalogService({ run, now: NOW, cache: noCache, filterOptions: async () => ({ cities: [{ value: 'Chennai', variants: ['Chennai'] }] }) });
    const fa = await svc.facets({ status: 'upcoming', category: 'residential', city: 'Chennai', subtype: ['duplex'] });
    assert.deepEqual(fa.residentialSubtypes, [
      { value: 'apartment', label: 'Flat', count: 54 },
      { value: 'independent-house', label: 'Independent House', count: 0 },
      { value: 'duplex', label: 'Duplex House', count: 0 },
    ], 'all three, fixed order; rows outside Residential (slug NULL) are not counted');
    const q = seen.find((s) => isSubtypeFacet(s.sql));
    assert.ok(q, 'subtype facet query ran');
    assert.ok(q.params.some((p) => Array.isArray(p) && p.includes('Chennai')), 'keeps the city filter');
    assert.ok(q.params.includes(NOW()), 'keeps the status filter');
    assert.ok(!q.params.some((p) => Array.isArray(p) && p.length === 1 && p[0] === 'duplex'), 'ignores its own subtype filter');
  });

  test('routes: /catalog takes no parameters; /facets accepts the listing parameters and rejects unknown ones', async () => {
    const calls = [];
    const app = express();
    app.use('/api/catalog', createCatalogRouter({ service: { catalog: async () => ({ hubs: [] }), facets: async (f) => { calls.push(f); return { total: 0 }; } } }));
    app.use(errorHandler);
    assert.equal((await request(app).get('/api/catalog')).status, 200);
    assert.equal((await request(app).get('/api/catalog?x=1')).status, 400);
    const r = await request(app).get('/api/catalog/facets?category=gold&status=all&page=3&limit=20&sort=newest');
    assert.equal(r.status, 200);
    assert.match(r.headers['cache-control'], /public/);
    assert.deepEqual(calls[0], { category: 'gold', status: 'all' }, 'paging and sort never change facets');
    assert.equal((await request(app).get('/api/catalog/facets?category=jewels')).status, 400);
    assert.equal((await request(app).get('/api/catalog/facets?drop=table')).status, 400);
  });
});

describe('pricing', () => {
  // A fake read-only connection: returns the given rows for the public-plans query, or throws the given error.
  const q = (rowsOrError) => ({
    query: async (sql) => {
      assert.match(sql, /WHERE is_enabled = 1 AND is_visible = 1/);
      if (rowsOrError instanceof Error) throw rowsOrError;
      return [rowsOrError];
    },
  });
  const row = (o) => ({ id: 1, description: null, features: '[]', badge: null, sort_order: 0, is_enabled: 1, is_visible: 1, version: 1, updated_at: '2026-12-28 10:00:00', ...o });
  const ROWS = [
    row({ id: 1, slug: 'monthly', name: 'Monthly', price_inr: 300, duration_months: 1, features: '["All auction details"]' }),
    row({ id: 2, slug: 'yearly', name: 'Yearly', price_inr: 2400, duration_months: 12, badge: 'Best value', updated_at: '2026-12-28 11:00:00' }),
  ];

  test('selling switched off (the default) → checkout gets not_approved, before any database read', async () => {
    const never = { query: async () => { throw new Error('must not query'); } };
    assert.deepEqual(toPublicPricing(await loadPricing({ q: never, approved: false })), { available: false, reason: 'not_approved', checkoutAvailable: false, checkoutRestricted: false });
    for (const v of [undefined, '', 'false', 'TRUE', '1', 'yes']) assert.equal(pricingApproved({ PRICING_APPROVED: v }), false, String(v));
    assert.equal(pricingApproved({ PRICING_APPROVED: 'true' }), true);
  });

  test('migration 005 not applied → pricing_not_setup, kept apart from a real database error; nothing is defaulted', async () => {
    const r = toPublicPricing(await loadPricing({ approved: true, q: q(Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' })) }));
    assert.deepEqual(r, { available: false, reason: 'pricing_not_setup', checkoutAvailable: false, checkoutRestricted: false });
    // The public display path (no PRICING_APPROVED needed): a missing table, or one the read account has no grant on
    // because it doesn't exist yet, is "not set up"; a connection or server problem stays "unavailable".
    const fail = (code) => loadPublicPlans({ q: q(Object.assign(new Error('x'), { code })) });
    for (const code of ['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR', 'ER_BAD_FIELD_ERROR']) assert.equal((await fail(code)).reason, 'pricing_not_setup', code);
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ER_LOCK_WAIT_TIMEOUT', undefined]) assert.equal((await fail(code)).reason, 'unavailable', String(code));
  });

  test('no plan both enabled and visible → no_plans; a database error → unavailable', async () => {
    assert.deepEqual(toPublicPricing(await loadPricing({ approved: true, q: q([]) })), { available: false, reason: 'no_plans', checkoutAvailable: false, checkoutRestricted: false });
    assert.equal((await loadPricing({ approved: true, q: q(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })) })).reason, 'unavailable');
  });

  test('published plans are served with derived per-month prices; admin bookkeeping stays on the server', async () => {
    const r = toPublicPricing(await loadPricing({ approved: true, q: q(ROWS) }));
    assert.equal(r.available, true);
    assert.deepEqual(r.plans.map((p) => [p.id, p.priceInr, p.perMonthInr, p.bestValue]), [['monthly', 300, 300, false], ['yearly', 2400, 200, true]]);
    assert.deepEqual(r.plans[0].features, ['All auction details']);
    assert.equal(r.plans[1].badge, 'Best value');
    assert.equal(r.updatedAt, '2026-12-28 11:00:00');
    for (const p of r.plans) for (const k of ['version', 'enabled', 'visible', 'createdBy', 'updatedBy', 'sortOrder']) assert.equal(p[k], undefined, k);
    assert.equal(r.checkoutAvailable, false);
  });

  test('the payments contract: id is the slug, whole rupees, months, PREMIUM', async () => {
    const r = await loadPricing({ approved: true, q: q(ROWS) });
    assert.deepEqual(r.pricing.plans.map(({ id, name, durationMonths, priceInr, accountType }) => ({ id, name, durationMonths, priceInr, accountType })), [
      { id: 'monthly', name: 'Monthly', durationMonths: 1, priceInr: 300, accountType: 'PREMIUM' },
      { id: 'yearly', name: 'Yearly', durationMonths: 12, priceInr: 2400, accountType: 'PREMIUM' },
    ]);
    assert.equal(r.pricing.currency, 'INR');
  });

  test('the cached source is cleared at once after an admin change', async () => {
    let rows = ROWS.slice(0, 1);
    const source = createPricingSource({ load: () => loadPricing({ approved: true, q: q(rows) }), ttlMs: 60_000 });
    assert.equal((await source()).plans.length, 1);
    rows = ROWS;
    assert.equal((await source()).plans.length, 1, 'cached');
    invalidatePricing();
    assert.equal((await source()).plans.length, 2);
  });

  test('plans are SHOWN without PRICING_APPROVED, but checkout stays closed and payments get no plan', async () => {
    let asked = 0;
    const page = (approved) => createPricingSource({ load: () => loadPublicPlans({ q: q(ROWS) }), approved: () => approved, checkoutReady: async () => { asked += 1; return true; } })();
    const off = await page(false);
    assert.equal(off.available, true); assert.equal(off.plans.length, 2);
    assert.equal(off.checkoutAvailable, false, 'even if payments themselves were ready');
    assert.equal(asked, 0);
    assert.equal((await page(true)).checkoutAvailable, true);
    assert.equal((await loadPricing({ q: q(ROWS), approved: false })).available, false);
  });

  test('original price and discount: worked out from the two prices, or both null', async () => {
    const r = toPublicPricing(await loadPublicPlans({ q: q([row({ slug: 'a', name: 'A', price_inr: 2000, original_price_inr: 3500, duration_months: 3 }), row({ slug: 'b', name: 'B', price_inr: 300, original_price_inr: null, duration_months: 1 })]) }));
    assert.deepEqual(r.plans.map((p) => [p.originalPriceInr, p.discountPercent]), [[3500, 43], [null, null]]);
    assert.deepEqual([discountPercent(1200, 1500), discountPercent(3500, 6000), discountPercent(6000, 12000), discountPercent(5, 5)], [20, 42, 50, null]);
  });

  test('one pricing source: plans are read only through the application database (aquection_db), never a separate one', () => {
    const dir = new URL('../src/pricing/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
    assert.deepEqual(files, ['pricing.config.js', 'pricing.repository.js']);
    for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /auctionhub_local|PRICING_LOCAL_DB|createPool|33306/, f);
    assert.match(readFileSync(new URL('pricing.config.js', dir), 'utf8'), /import \{ query as readQuery \} from '\.\.\/config\/db\.js'/);
  });

  test('GET /api/pricing returns the source result', async () => {
    const app = express();
    app.use('/api/pricing', createPricingRouter({ source: async () => ({ available: false, reason: 'pricing_not_setup', checkoutAvailable: false }) }));
    const r = await request(app).get('/api/pricing');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.available, false);
    // Browsers must revalidate: a cached old price must never sit beside a checkout that charges the new one.
    assert.equal(r.headers['cache-control'], 'no-cache');
  });
});
