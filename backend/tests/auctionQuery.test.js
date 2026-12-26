import { test } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2';
import { buildListQuery, escapeLike, statusSql } from '../src/services/auctionQuery.js';
import { listQuerySchema } from '../src/validation/auction.schemas.js';

const now = '2026-12-24 13:30:00';
const build = (q, ctx = {}) => {
  const f = listQuerySchema.parse(q);
  const r = buildListQuery(f, { now, ...ctx });
  return { ...r, sql: mysql.format(`SELECT id FROM auctions WHERE ${r.where} ORDER BY ${r.orderBy}`, r.params) };
};

test('defaults: active + upcoming, soonest first', () => {
  const { sql } = build({});
  assert.match(sql, /is_active = 1 AND auction_date > '2026-12-24 13:30:00'/);
  assert.match(sql, /ORDER BY auction_date IS NULL, auction_date ASC/);
});

test('every user value is escaped, wildcards neutralised', () => {
  const { sql } = build({ q: "50%_off' OR 1=1 --", status: 'all' });
  assert.ok(sql.includes("LIKE '%50\\\\%\\\\_off\\' OR 1=1 --%'"), sql);
  assert.equal(escapeLike('a%b_c\\'), 'a\\%b\\_c\\\\');
});

test('placeholders count matches params', () => {
  const r = buildListQuery(listQuerySchema.parse({ q: 'chennai', category: 'land', city: 'Chennai', bank: 'SBI', minPrice: '100', maxPrice: '900', from: '2027-01-01', to: '2027-01-31', possession: 'physical', status: 'past' }), { now, cityVariants: ['Chennai', 'Chennai '] });
  const placeholders = (r.where.match(/\?/g) ?? []).length;
  const expanded = r.params.length; // arrays count once per `?`
  assert.equal(placeholders, expanded);
  assert.match(r.orderBy, /auction_date DESC/);
});

test('unknown city returns no rows rather than ignoring the filter', () => {
  assert.match(build({ city: 'Atlantis' }, { cityVariants: [] }).where, /1 = 0/);
});

test('status SQL variants', () => {
  assert.equal(statusSql('all', now), null);
  assert.equal(statusSql('tbc', now).sql, 'auction_date IS NULL');
  assert.deepEqual(statusSql('live', now).params, [now, now, '2026-12-24']);
});

test('validation rejects bad input', () => {
  for (const bad of [{ limit: '500' }, { page: '0' }, { q: 'a' }, { status: 'sold' }, { sort: 'id; DROP' }, { minPrice: '9', maxPrice: '1' }, { from: '2027-13-40' }, { category: 'castles' }, { unknown: '1' }]) {
    assert.equal(listQuerySchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test('status=all defaults to relevance: upcoming first, with its params after the WHERE params', () => {
  const r = buildListQuery(listQuerySchema.parse({ status: 'all', city: 'Chennai' }), { now, cityVariants: ['Chennai'] });
  assert.match(r.orderBy, /^\(auction_date > \?\) DESC/);
  assert.deepEqual(r.orderParams, [now, now]);
  assert.equal((r.orderBy.match(/\?/g) ?? []).length, r.orderParams.length);
});

test('hasImage excludes placeholders and, without a media host, relative paths', () => {
  const f = listQuerySchema.parse({ hasImage: 'true', status: 'all' });
  const withHost = buildListQuery(f, { now, placeholders: ['/uploads/generic.png'], mediaConfigured: true });
  const sql = mysql.format(withHost.where, withHost.params);
  assert.match(sql, /image_url LIKE '\/uploads\/%'/);
  assert.match(sql, /NOT IN \('\/uploads\/generic.png'\)/);
  const noHost = buildListQuery(f, { now, placeholders: [], mediaConfigured: false });
  assert.doesNotMatch(noHost.where, /uploads/);
  assert.equal(listQuerySchema.safeParse({ hasImage: 'yes' }).success, false);
});

test('category: a slug or a group becomes a parameterised IN list', () => {
  assert.match(build({ category: 'land' }).sql, /END\) IN \('land'\)/);
  assert.match(build({ category: 'residential' }).sql, /END\) IN \('apartments', 'houses'\)/);
  assert.match(build({ category: 'machinery-vehicles' }).sql, /END\) IN \('vehicles', 'machinery'\)/);
  assert.throws(() => build({ category: 'residential,land' }));
});

test('subtype: comma list is validated, de-duplicated and becomes one parameterised IN list', () => {
  const r = build({ category: 'residential', subtype: 'apartment, duplex,apartment', status: 'all' });
  assert.match(r.sql, /'apartment' WHEN 'houses' THEN \(CASE WHEN property_type REGEXP '\(\?i\)\\\\bduplex'/);
  assert.match(r.sql, /END\) IN \('apartment', 'duplex'\)/);
  assert.equal((r.where.match(/\?/g) ?? []).length, r.params.length);
  assert.equal(listQuerySchema.safeParse({ subtype: 'villa' }).success, false);
  assert.equal(listQuerySchema.safeParse({ subtype: ' , ' }).success, false);
  assert.equal(listQuerySchema.safeParse({ subtype: "apartment' OR 1=1" }).success, false);
  assert.doesNotMatch(build({ category: 'residential' }).sql, /THEN 'apartment'/); // no subtype → no extra condition
});
