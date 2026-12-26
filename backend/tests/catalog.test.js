// /api/catalog and /api/pricing: catalogue shaping, facet scoping, pricing file validation. No database here;
// counts against real MySQL are checked in tests/admin.persistence.e2e.test.js and were verified read-only on live data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createCatalogService, HUBS } from '../src/catalog/catalog.service.js';
import { createCatalogRouter, createPricingRouter } from '../src/catalog/catalog.routes.js';
import { loadPricing, toPublicPricing } from '../src/pricing/pricing.config.js';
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

const dir = await mkdtemp(path.join(os.tmpdir(), 'pricing-'));
describe('pricing', () => {
  const file = async (name, body) => { const p = path.join(dir, name); await writeFile(p, typeof body === 'string' ? body : JSON.stringify(body)); return p; };
  const VALID = {
    currency: 'INR', approval: { approvedBy: 'Site owner', approvedOn: '2026-12-26' },
    plans: [{ id: 'monthly', name: 'Monthly', durationMonths: 1, priceInr: 300 }, { id: 'yearly', name: 'Yearly', durationMonths: 12, priceInr: 2400 }],
  };

  test('switched off (the default) → not available, even with a valid approved file', async () => {
    const ok = await file('approved-but-off.json', VALID);
    for (const v of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      assert.deepEqual(toPublicPricing(await loadPricing({ PRICING_APPROVED: v, PRICING_CONFIG_FILE: ok })), { available: false, reason: 'not_approved', checkoutAvailable: false }, String(v));
    }
  });

  test('no file → not available; nothing is defaulted', async () => {
    const r = toPublicPricing(await loadPricing({ PRICING_APPROVED: 'true', PRICING_CONFIG_FILE: path.join(dir, 'missing.json') }));
    assert.deepEqual(r, { available: false, reason: 'not_configured', checkoutAvailable: false });
  });

  test('a file without the owner approval, with unknown fields or bad prices is refused as a whole', async () => {
    for (const bad of [
      { ...VALID, approval: undefined },
      { ...VALID, plans: [{ ...VALID.plans[0], priceInr: -1 }] },
      { ...VALID, plans: [{ ...VALID.plans[0], priceInr: 99.5 }] },
      { ...VALID, discount: '50%' },
      { ...VALID, plans: [VALID.plans[0], VALID.plans[0]] },
      { ...VALID, currency: 'USD' },
    ]) {
      const r = await loadPricing({ PRICING_APPROVED: 'true', PRICING_CONFIG_FILE: await file(`bad-${Math.random()}.json`, bad) });
      assert.equal(r.available, false, JSON.stringify(bad));
      assert.equal(r.reason, 'invalid');
    }
    assert.equal((await loadPricing({ PRICING_APPROVED: 'true', PRICING_CONFIG_FILE: await file('broken.json', '{ nope') })).reason, 'invalid');
  });

  test('a valid file is served with derived per-month prices; approval details stay on the server', async () => {
    const r = toPublicPricing(await loadPricing({ PRICING_APPROVED: 'true', PRICING_CONFIG_FILE: await file('ok.json', VALID) }));
    assert.equal(r.available, true);
    assert.deepEqual(r.plans.map((p) => [p.id, p.priceInr, p.perMonthInr, p.bestValue]), [['monthly', 300, 300, false], ['yearly', 2400, 200, true]]);
    assert.equal(r.approval, undefined);
    assert.equal(r.approvedOn, '2026-12-26');
    assert.equal(r.checkoutAvailable, false);
  });

  test('GET /api/pricing returns the source result', async () => {
    const app = express();
    app.use('/api/pricing', createPricingRouter({ source: async () => ({ available: false, reason: 'not_configured', checkoutAvailable: false }) }));
    const r = await request(app).get('/api/pricing');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.available, false);
  });
});
