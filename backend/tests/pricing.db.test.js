// PERSISTENCE: admin pricing plans against REAL MySQL on the local throwaway test server (127.0.0.1:33306), in a
// database and two accounts of this suite's own (never auctionhub_test's shared accounts, never aquection_db).
// Migration 005 and docs/sql/auctionhub_pricing.grants.sql are applied as written; everything is dropped afterwards.
// Skipped when the local test server isn't running (npm run testdb:up).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import mysql from 'mysql2/promise';
import { TESTDB_HOME, TEST_DB, grantStatements, isUp } from '../scripts/testdb.mjs';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { createPricingAdminService } from '../src/admin/pricing.service.js';
import { checkWriter } from '../src/admin/writerDb.js';
import { readDevPreviewConfig } from '../src/admin/devPreview.js';
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { createPricingSource, loadPricing, loadPublicPlans } from '../src/pricing/pricing.config.js';

const available = await isUp();
if (!available) test('PRICING PERSISTENCE NOT CHECKED: local test DB not running (npm run testdb:up)', { skip: 'local test DB not running' }, () => {});

const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(43);
const ADMINS = { super: { id: 8, email: 'owner@example.invalid', fullName: 'Owner', role: 'SUPER_ADMIN' }, admin: { id: 7, email: 'ops@example.invalid', fullName: 'Ops', role: 'ADMIN' } };
const tag = randomBytes(4).toString('hex');
const DB = `ahpricing_${tag}`;
const W = `ahp_w_${tag}`;
const RO = `ahp_ro_${tag}`;
const migration = async (name) => (await readFile(path.join(import.meta.dirname, '..', 'migrations', name), 'utf8'))
  .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

describe('admin pricing plans (local test database)', { skip: available ? false : 'local test DB not running' }, () => {
  let root; let writer; let ro; let app; const audits = []; let source; let roQ;

  before(async () => {
    const base = { host: TEST_DB.host, port: TEST_DB.port };
    assert.equal(base.host, '127.0.0.1'); assert.equal(base.port, 33306); // hard stop: local throwaway server only
    root = await mysql.createConnection({ ...base, user: 'root', password: '', multipleStatements: true, dateStrings: true });
    await root.query(`CREATE DATABASE \`${DB}\``);
    await root.query(`USE \`${DB}\``);
    await root.query(await migration('005_auctionhub_pricing_plans.up.sql'));
    const pw = { w: randomBytes(18).toString('base64url'), ro: randomBytes(18).toString('base64url') };
    await root.query(`CREATE USER '${W}'@'localhost' IDENTIFIED BY ?`, [pw.w]);
    await root.query(`CREATE USER '${RO}'@'localhost' IDENTIFIED BY ?`, [pw.ro]);
    for (const s of await grantStatements(DB, 'auctionhub_pricing.grants.sql')) {
      await root.query(s.replaceAll("'auctionhub_writer'@", `'${W}'@`).replaceAll("'auctionhub_ro'@", `'${RO}'@`));
    }
    const key = await readFile(path.join(TESTDB_HOME, 'data', 'public_key.pem'), 'utf8');
    const conn = { ...base, database: DB, dateStrings: true, serverPublicKey: key, allowPublicKeyRetrieval: false, connectionLimit: 3 };
    writer = mysql.createPool({ ...conn, user: W, password: pw.w });
    ro = mysql.createPool({ ...conn, user: RO, password: pw.ro });
    roQ = { query: (sql, params) => ro.query(sql, params) };
    source = createPricingSource({ load: () => loadPublicPlans({ q: roQ }), approved: () => false, ttlMs: 60_000 });

    const pricingService = createPricingAdminService({ getPool: () => writer, readQuery: roQ, audit: (e) => audits.push(e), checkoutApproved: () => true });
    app = express();
    app.use(express.json());
    app.use('/api/admin', createAdminRouter({
      adminAuthService: { authenticate: async (t) => { if (!ADMINS[t]) throw Object.assign(new Error('x'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' }); return { admin: ADMINS[t], mustChangePassword: false, session: {} }; } },
      adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
      adminCfg: { isProd: false, panelApproved: true, userDirectoryApproved: false, writesApproved: false, pricingWritesApproved: true },
      adminService: {}, insightsService: {}, checks: { registration: async () => [], passwordReset: async () => [] },
      devPreviewCfg: readDevPreviewConfig({}), devAdminService: {}, writeService: {}, pricingService,
      writerCheck: () => checkWriter({ cfg: { database: DB, problems: [] }, getPool: () => writer }),
      mediaHosts: [], log: () => {},
    }));
    app.use(errorHandler);
  });
  after(async () => {
    await writer?.end(); await ro?.end();
    if (root) {
      await root.query(`DROP USER IF EXISTS '${W}'@'localhost', '${RO}'@'localhost'`);
      await root.query(`DROP DATABASE IF EXISTS \`${DB}\``);
      await root.end();
    }
  });

  const send = (method, p, body, who = 'super') => request(app)[method](`/api/admin${p}`)
    .set('Cookie', [`ah_admin=${who}`, `ah_csrf=${CSRF}`]).set('X-CSRF-Token', CSRF).set('Origin', ORIGIN).send(body);
  const publicNow = async () => { source.clear(); return source(); };

  test('the writer with the pricing grants passes the runtime grant check (no DELETE, no other table)', async () => {
    assert.deepEqual(await checkWriter({ cfg: { database: DB, problems: [] }, getPool: () => writer }), []);
    const [grants] = await writer.query('SHOW GRANTS');
    assert.ok(!grants.map((g) => Object.values(g)[0]).join('\n').match(/DELETE|DROP|ALTER/));
  });

  test('empty table → the public page has no plans, nothing defaulted', async () => {
    assert.deepEqual(await publicNow(), { available: false, reason: 'no_plans', checkoutAvailable: false, checkoutRestricted: false });
    assert.deepEqual((await send('get', '/pricing/plans')).body.data, { configured: true, checkoutApproved: true, plans: [] });
  });

  let monthly; let yearly;
  test('SUPER_ADMIN creates plans; new plans start disabled and hidden', async () => {
    const r1 = await send('post', '/pricing/plans', { slug: 'monthly', name: 'Monthly', priceInr: 499, durationMonths: 1, features: ['All auction details'] });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    monthly = r1.body.data;
    assert.equal(monthly.enabled, false); assert.equal(monthly.visible, false); assert.equal(monthly.version, 1);
    assert.equal(monthly.createdBy, 8);
    assert.match(monthly.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const r2 = await send('post', '/pricing/plans', { slug: 'yearly', name: 'Yearly', priceInr: 3999, durationMonths: 12, features: ['All auction details', 'Email alerts'], badge: 'Best value', sortOrder: 2, enabled: true, visible: true });
    yearly = r2.body.data;
    assert.equal(r2.status, 201);
    assert.deepEqual(audits.map((a) => [a.action, a.table, a.adminId]), [['pricing.create', 'auctionhub_pricing_plans', 8], ['pricing.create', 'auctionhub_pricing_plans', 8]]);
    // Only the enabled + visible plan is public.
    const pub = await publicNow();
    assert.deepEqual(pub.plans.map((p) => [p.id, p.priceInr, p.durationMonths, p.badge]), [['yearly', 3999, 12, 'Best value']]);
  });

  test('duplicate plan code → 409; ADMIN may not save; nothing written', async () => {
    const dup = await send('post', '/pricing/plans', { slug: 'monthly', name: 'Again', priceInr: 1, durationMonths: 1 });
    assert.equal(dup.status, 409); assert.equal(dup.body.code, 'ADMIN_DUPLICATE_PLAN');
    const forbidden = await send('patch', `/pricing/plans/${monthly.id}`, { version: 1, priceInr: 1 }, 'admin');
    assert.equal(forbidden.status, 403);
    const [[{ n }]] = await root.query('SELECT COUNT(*) n FROM auctionhub_pricing_plans');
    assert.equal(n, 2);
  });

  test('enable + show a plan, change its amount, duration and features → the public page reflects it', async () => {
    const r = await send('patch', `/pricing/plans/${monthly.id}`, { version: 1, enabled: true, visible: true, priceInr: 599, durationMonths: 2, features: ['All auction details', 'Saved searches'], description: 'Two months of access' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.version, 2);
    assert.deepEqual(r.body.data.changed.sort(), ['description', 'durationMonths', 'enabled', 'features', 'priceInr', 'visible']);
    monthly = r.body.data;
    const pub = await publicNow();
    const m = pub.plans.find((p) => p.id === 'monthly');
    assert.deepEqual([m.priceInr, m.durationMonths, m.perMonthInr, m.description], [599, 2, 300, 'Two months of access']);
    assert.deepEqual(m.features, ['All auction details', 'Saved searches']);
    // sort_order: monthly (0) before yearly (2)
    assert.deepEqual(pub.plans.map((p) => p.id), ['monthly', 'yearly']);
  });

  test('a stale version → 409 ADMIN_EDIT_CONFLICT and the stored plan is unchanged', async () => {
    const r = await send('patch', `/pricing/plans/${monthly.id}`, { version: 1, priceInr: 1 });
    assert.equal(r.status, 409); assert.equal(r.body.code, 'ADMIN_EDIT_CONFLICT');
    const [[row]] = await root.query('SELECT price_inr, version FROM auctionhub_pricing_plans WHERE id = ?', [monthly.id]);
    assert.deepEqual([row.price_inr, row.version], [599, 2]);
  });

  test('saving the same values changes nothing (no version bump, no audit)', async () => {
    const before = audits.length;
    const r = await send('patch', `/pricing/plans/${monthly.id}`, { version: 2, priceInr: 599 });
    assert.equal(r.status, 200); assert.deepEqual(r.body.data.changed, []); assert.equal(r.body.data.version, 2);
    assert.equal(audits.length, before);
  });

  test('disable → gone from the public page and from checkout; hide works the same way', async () => {
    let r = await send('patch', `/pricing/plans/${yearly.id}`, { version: 1, enabled: false });
    assert.equal(r.status, 200);
    let pub = await publicNow();
    assert.deepEqual(pub.plans.map((p) => p.id), ['monthly']);
    assert.equal((await loadPricing({ q: roQ, approved: true })).pricing.plans.some((p) => p.id === 'yearly'), false, 'checkout no longer offers it');
    r = await send('patch', `/pricing/plans/${monthly.id}`, { version: 2, visible: false });
    pub = await publicNow();
    assert.deepEqual(pub, { available: false, reason: 'no_plans', checkoutAvailable: false, checkoutRestricted: false });
    // The admin list still shows both, with their flags.
    const list = (await send('get', '/pricing/plans')).body.data.plans;
    assert.deepEqual(list.map((p) => [p.slug, p.enabled, p.visible]), [['monthly', true, false], ['yearly', false, true]]);
  });

  test('unknown plan → 404; DELETE is refused by the API and by the database', async () => {
    assert.equal((await send('patch', '/pricing/plans/999999', { version: 1, priceInr: 5 })).body.code, 'PRICING_PLAN_NOT_FOUND');
    assert.equal((await send('delete', `/pricing/plans/${monthly.id}`)).status, 405);
    await assert.rejects(writer.query('DELETE FROM auctionhub_pricing_plans WHERE id = ?', [monthly.id]), /DELETE command denied/);
    await assert.rejects(writer.query('UPDATE auctionhub_pricing_plans SET slug = ? WHERE id = ?', ['renamed', monthly.id]), /denied/);
  });

  test('the read-only account can read but never write; the table checks reject bad values', async () => {
    await assert.rejects(ro.query("UPDATE auctionhub_pricing_plans SET price_inr = 1"), /denied/);
    await assert.rejects(ro.query("INSERT INTO auctionhub_pricing_plans (slug, name, price_inr, duration_months, features, created_at, updated_at) VALUES ('x','x',1,1,'[]',NOW(),NOW())"), /denied/);
    await assert.rejects(writer.query("INSERT INTO auctionhub_pricing_plans (slug, name, price_inr, duration_months, features, created_at, updated_at) VALUES ('zero','x',0,1,'[]',NOW(),NOW())"), /chk_ahpp_price/);
    await assert.rejects(writer.query("INSERT INTO auctionhub_pricing_plans (slug, name, price_inr, duration_months, features, created_at, updated_at) VALUES ('long','x',5,61,'[]',NOW(),NOW())"), /chk_ahpp_months/);
  });

  const DEFAULTS = [['1-month', '1 Month', 1200, 1500, 20, 1, null], ['3-months', '3 Months', 2000, 3500, 43, 3, null], ['6-months', '6 Months', 3500, 6000, 42, 6, 'Most Popular'], ['1-year', '1 Year', 6000, 12000, 50, 12, null]];
  const defaults = (r) => r.plans.map((p) => [p.id, p.name, p.priceInr, p.originalPriceInr, p.discountPercent, p.durationMonths, p.badge]);
  const all = async () => (await root.query('SELECT * FROM auctionhub_pricing_plans ORDER BY id'))[0];
  test('migration 006 adds the four default plans hidden and disabled; once published they are shown, but not for sale', async () => {
    const own = await all();
    await root.query(await migration('006_auctionhub_default_plans.up.sql'));
    assert.deepEqual((await all()).slice(0, own.length), own, 'plans an admin made are unchanged');
    assert.ok((await all()).slice(own.length).every((r) => !r.is_enabled && !r.is_visible));
    const hidden = await publicNow();
    assert.ok(!(hidden.plans ?? []).some((p) => p.id === '1-month'), 'not shown until a SUPER_ADMIN publishes them');
    await root.query("UPDATE auctionhub_pricing_plans SET is_enabled = 1, is_visible = 1 WHERE slug IN ('1-month', '3-months', '6-months', '1-year')");
    const pub = await publicNow();
    assert.deepEqual(defaults(pub), DEFAULTS);
    for (const p of pub.plans) assert.deepEqual(p.features, ['Full auction details', 'Sale notices', 'Past auction information', 'One-time payment, no auto-renewal']);
    assert.equal(pub.checkoutAvailable, false);
    assert.deepEqual(await loadPricing({ q: roQ, approved: false }), { available: false, reason: 'not_approved' }, 'payments get no plan');
  });

  test('running 006 again adds nothing and never undoes an admin edit', async () => {
    const plans = (await send('get', '/pricing/plans')).body.data.plans;
    const id = (slug) => plans.find((p) => p.slug === slug).id;
    assert.equal((await send('patch', `/pricing/plans/${id('3-months')}`, { version: 1, priceInr: 2100, originalPriceInr: 4200, features: ['Edited'] })).status, 200);
    assert.equal((await send('patch', `/pricing/plans/${id('1-year')}`, { version: 1, visible: false })).status, 200);
    assert.deepEqual(defaults(await publicNow()).map((p) => [p[0], p[2], p[4]]), [['1-month', 1200, 20], ['3-months', 2100, 50], ['6-months', 3500, 42]], 'public page follows the admin');
    const before = await all();
    await root.query(await migration('006_auctionhub_default_plans.up.sql'));
    await root.query(await migration('006_auctionhub_default_plans.up.sql'));
    assert.deepEqual(await all(), before);
  });

  test('original price must stay above the amount, also when only one of them is sent; it can be cleared', async () => {
    const p = (await send('get', '/pricing/plans')).body.data.plans.find((x) => x.slug === '6-months');
    for (const body of [{ priceInr: 6000 }, { originalPriceInr: 3500 }, { originalPriceInr: 9.5 }, { priceInr: 10, originalPriceInr: 5 }]) {
      assert.equal((await send('patch', `/pricing/plans/${p.id}`, { version: 1, ...body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await send('post', '/pricing/plans', { slug: 'bad', name: 'Bad', priceInr: 10, originalPriceInr: 10, durationMonths: 1 })).status, 400);
    await assert.rejects(writer.query('UPDATE auctionhub_pricing_plans SET original_price_inr = 1 WHERE id = ?', [p.id]), /chk_ahpp_original/);
    const r = await send('patch', `/pricing/plans/${p.id}`, { version: 1, originalPriceInr: null });
    assert.equal(r.status, 200); assert.equal(r.body.data.originalPriceInr, null);
    assert.equal((await publicNow()).plans.find((x) => x.id === '6-months').discountPercent, null);
  });

  test('006 down removes only default plans nobody has edited', async () => {
    await root.query(await migration('006_auctionhub_default_plans.down.sql'));
    const left = (await all()).map((r) => r.slug);
    assert.deepEqual(left, ['monthly', 'yearly', '3-months', '6-months', '1-year']);
  });

  test('down migration removes only the plans table; then the public page reports pricing_not_setup', async () => {
    await root.query(await migration('005_auctionhub_pricing_plans.down.sql'));
    assert.deepEqual(await publicNow(), { available: false, reason: 'pricing_not_setup', checkoutAvailable: false, checkoutRestricted: false });
    // Before the grants are run, MySQL answers "access denied" instead of "no such table": same meaning for the page.
    await root.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${RO}'@'localhost'; CREATE TABLE other_table (x INT); GRANT SELECT ON \`${DB}\`.other_table TO '${RO}'@'localhost'`);
    await assert.rejects(ro.query('SELECT 1 FROM auctionhub_pricing_plans'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
    assert.equal((await publicNow()).reason, 'pricing_not_setup');
    assert.deepEqual((await send('get', '/pricing/plans')).body.data, { configured: false, checkoutApproved: true, plans: [] });
    const r = await send('post', '/pricing/plans', { slug: 'x1', name: 'X', priceInr: 5, durationMonths: 1 });
    assert.equal(r.status, 503);
  });
});
