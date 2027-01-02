// Payment switches, Live-key refusal, grant checks, the SDK gateway and the static safety of migration 004. No database, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { readPaymentsConfig } from '../src/payments/payments.config.js';
import { findPaymentGrantProblems } from '../src/payments/paymentsDb.js';
import { createPayments } from '../src/payments/payments.routes.js';
import { createRazorpayGateway } from '../src/payments/razorpay.gateway.js';
import { createPricingSource } from '../src/pricing/pricing.config.js';

const GOOD = {
  PAYMENTS_ENABLED: 'true', PAYMENTS_MODE: 'test', PAYMENTS_TEST_APPROVED: 'true', RAZORPAY_TEST_KEY_ID: 'rzp_test_unitTESTonly1', RAZORPAY_TEST_KEY_SECRET: 'key-secret-value-1', RAZORPAY_TEST_WEBHOOK_SECRET: 'webhook-secret-value-1',
  DB_HOST: '127.0.0.1', DB_NAME: 'x', DB_USER: 'ro', PAY_DB_USER: 'pay', PAY_DB_PASSWORD: 'p', PAY_DB_SERVER_PUBLIC_KEY: 'k.pem',
  AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
};
const LIVE = { ...GOOD, NODE_ENV: 'production', PAYMENTS_MODE: 'live', RAZORPAY_LIVE_KEY_ID: 'rzp_live_unitTESTonly1', RAZORPAY_LIVE_KEY_SECRET: 'live-key-secret-1', RAZORPAY_LIVE_WEBHOOK_SECRET: 'live-webhook-secret-1' };
const problems = (e) => readPaymentsConfig(e).problems;

test('the other application time zone must be set (a purchase starts after Premium it gave)', () => {
  for (const v of [undefined, '', 'Asia/Kolkata', '+5:30']) assert.match(problems({ ...GOOD, AUTH_LEGACY_TIME_ZONE: v }).join(), /AUTH_LEGACY_TIME_ZONE/, String(v));
  assert.equal(readPaymentsConfig({ ...GOOD, AUTH_LEGACY_TIME_ZONE: '+05:30' }).legacyTimeZone, '+05:30');
});

test('grants: reading three users columns is allowed; any other access to users is refused', () => {
  const base = ['GRANT USAGE ON *.* TO `pay`@`localhost`'];
  const ok = 'GRANT SELECT (`id`, `account_type`, `plan_expiry_date`) ON `x`.`users` TO `pay`@`localhost`';
  assert.deepEqual(findPaymentGrantProblems([...base, ok], 'x'), []);
  for (const bad of ['GRANT SELECT ON `x`.`users` TO `pay`@`localhost`', 'GRANT SELECT (`id`, `email`) ON `x`.`users` TO `pay`@`localhost`',
    'GRANT UPDATE (`account_type`) ON `x`.`users` TO `pay`@`localhost`', 'GRANT SELECT (`id`), INSERT ON `x`.`users` TO `pay`@`localhost`']) {
    assert.ok(findPaymentGrantProblems([...base, bad], 'x').length > 0, bad);
  }
});

function appFor(env, extra = {}) {
  const calls = [];
  const logs = [];
  const p = createPayments({ cfg: readPaymentsConfig(env), getPool: () => { calls.push('db'); throw new Error('no db'); }, gateway: new Proxy({}, { get: () => () => { calls.push('razorpay'); } }), sessionService: { authenticate: async () => { calls.push('auth'); return { id: 1 }; } }, log: (l) => logs.push(l), ...extra });
  const app = express();
  app.post('/api/payments/webhook', ...p.webhook); app.use(express.json()); app.use('/api/payments', p.router); app.use(errorHandler);
  return { app, calls, logs, p };
}
const ROUTES = [['post', '/orders'], ['post', '/verify'], ['get', `/orders/ahp_${'a'.repeat(32)}`], ['post', '/webhook']];

test('TEST and LIVE: chosen only by PAYMENTS_MODE, separate credentials, never mixed or guessed', () => {
  const live = { ...LIVE, PAYMENTS_LIVE_APPROVED: 'true' };
  assert.deepEqual(problems(live), []);
  assert.equal(readPaymentsConfig(live).keyId, LIVE.RAZORPAY_LIVE_KEY_ID); assert.equal(readPaymentsConfig(live).webhookSecret, LIVE.RAZORPAY_LIVE_WEBHOOK_SECRET);
  const test = { ...live, PAYMENTS_MODE: 'test', PAYMENT_TESTER_IDS: '7' };
  assert.deepEqual(problems(test), [], 'only PAYMENTS_MODE changes between the two');
  assert.equal(readPaymentsConfig(test).keyId, GOOD.RAZORPAY_TEST_KEY_ID);
  for (const v of [undefined, '', 'TEST', 'Live', 'prod']) assert.match(problems({ ...live, PAYMENTS_MODE: v }).join(), /PAYMENTS_MODE/);
  assert.match(problems({ ...live, NODE_ENV: 'development' }).join(), /only when NODE_ENV is production/);
  assert.match(problems({ ...live, RAZORPAY_LIVE_KEY_ID: GOOD.RAZORPAY_TEST_KEY_ID }).join(), /not a live key/);
  assert.match(problems({ ...GOOD, RAZORPAY_TEST_KEY_ID: LIVE.RAZORPAY_LIVE_KEY_ID }).join(), /not a test key/);
  assert.match(problems({ ...live, RAZORPAY_LIVE_WEBHOOK_SECRET: GOOD.RAZORPAY_TEST_WEBHOOK_SECRET }).join(), /must be different/);
  assert.match(problems({ ...GOOD, RAZORPAY_TEST_KEY_ID: '', RAZORPAY_KEY_ID: 'rzp_test_unitTESTonly1' }).join(), /RAZORPAY_TEST_KEY_ID is not set/, 'old names are not used');
});

test('testers: named accounts only in production; test Premium follows the same list; live is for everyone', () => {
  const access = (e) => readPaymentsConfig({ ...GOOD, ...e }).access;
  const prod = access({ NODE_ENV: 'production', PAYMENT_TESTER_IDS: '7, 9' });
  assert.deepEqual([7, 9, 8].map(prod.canCheckout), [true, true, false]);
  assert.deepEqual([7, 8].map(prod.paidModesFor), [['live', 'test'], ['live']]);
  assert.equal(prod.testersOnly, true);
  assert.match(problems({ ...GOOD, NODE_ENV: 'production' }).join(), /PAYMENT_TESTER_IDS is empty/);
  for (const v of ['7;9', 'all', '*', '0', '-1', '7,x']) {
    assert.match(problems({ ...GOOD, PAYMENT_TESTER_IDS: v }).join(), /not a comma-separated list/, v);
    assert.equal(access({ PAYMENT_TESTER_IDS: v }).canCheckout(7), false, v);
  }
  assert.equal(access({}).canCheckout(8), true, 'throwaway database, no list: everyone');
  assert.deepEqual(access({ PAYMENTS_TEST_APPROVED: '' }).paidModesFor(7), ['live']);
  const live = access({ ...LIVE, PAYMENTS_LIVE_APPROVED: 'true', PAYMENT_TESTER_IDS: '7' });
  assert.equal(live.canCheckout(8), true); assert.deepEqual(live.paidModesFor(7), ['live'], 'after going live, test payments give nobody Premium');
});

test('Premium from AuctionBank is never carried over (owner decision 31 Dec 2026), even for listed ids', () => {
  const access = (list) => readPaymentsConfig({ ...GOOD, PREMIUM_VERIFIED_USER_IDS: list }).access;
  for (const list of [undefined, '3', '3,4', '3,all']) for (const id of [3, 4]) assert.equal(access(list).otherPremiumVerified(id), false, `${list}/${id}`);
  assert.equal(access(undefined).premiumVerifiedIgnored, false);
  assert.equal(access('3').premiumVerifiedIgnored, true, 'a set list is reported as ignored');
});

test('a development process never takes payments on the production database', () => {
  for (const DB_NAME of ['aquection_db', 'AQUECTION_DB']) assert.match(problems({ ...GOOD, DB_NAME }).join(), /production database/);
});

test('OFF by default: only the exact word "true" switches payments on', () => {
  assert.equal(readPaymentsConfig({}).enabled, false);
  for (const v of ['', '1', 'yes', 'TRUE', 'false']) assert.ok(problems({ ...GOOD, PAYMENTS_ENABLED: v }).length, v);
  assert.deepEqual(problems(GOOD), []);
});

test('while off, every endpoint is 503 and neither the database, Razorpay nor sign-in is touched', async () => {
  for (const env of [{}, { ...GOOD, PAYMENTS_ENABLED: 'false' }]) {
    const { app, calls, p } = appFor(env);
    for (const [m, url] of ROUTES) {
      const r = await request(app)[m](`/api/payments${url}`);
      assert.equal(r.status, 503); assert.equal(r.body.code, 'PAYMENTS_UNAVAILABLE');
    }
    assert.equal(await p.isAvailable(), false);
    assert.deepEqual(calls, []);
  }
});

test('LIVE REFUSAL: live mode keeps everything off until PAYMENTS_LIVE_APPROVED is exactly "true"', async () => {
  for (const v of [undefined, 'false', 'yes', '1', 'True']) assert.match(problems({ ...LIVE, PAYMENTS_LIVE_APPROVED: v }).join(), /PAYMENTS_LIVE_APPROVED/);
  const { app, calls, logs } = appFor(LIVE);
  for (const [m, url] of ROUTES) assert.equal((await request(app)[m](`/api/payments${url}`)).status, 503);
  assert.deepEqual(calls, []);
  assert.match(logs[0], /PAYMENTS_LIVE_APPROVED/);
  for (const s of [LIVE.RAZORPAY_LIVE_KEY_ID, LIVE.RAZORPAY_LIVE_KEY_SECRET, LIVE.RAZORPAY_LIVE_WEBHOOK_SECRET]) assert.ok(!logs.join().includes(s));
  assert.deepEqual(problems({ ...LIVE, PAYMENTS_LIVE_APPROVED: 'true' }), []);
});

test('Test Mode switched on with a credential missing: named at startup, all endpoints 503, no value logged', async () => {
  for (const name of ['RAZORPAY_TEST_KEY_ID', 'RAZORPAY_TEST_KEY_SECRET', 'RAZORPAY_TEST_WEBHOOK_SECRET']) {
    for (const blank of [undefined, '', '   ']) {
      const { app, calls, logs } = appFor({ ...GOOD, [name]: blank });
      assert.equal(logs.length, 1, 'reported when the app starts, before any request');
      assert.ok(logs[0].includes(`${name} is not set`), logs[0]);
      for (const [m, url] of ROUTES) {
        const r = await request(app)[m](`/api/payments${url}`);
        assert.equal(r.status, 503);
        assert.doesNotMatch(r.text, /RAZORPAY|secret/i, 'the public answer does not say what is missing');
      }
      for (const v of [GOOD.RAZORPAY_TEST_KEY_ID, GOOD.RAZORPAY_TEST_KEY_SECRET, GOOD.RAZORPAY_TEST_WEBHOOK_SECRET]) assert.ok(!logs.join().includes(v));
      assert.deepEqual(calls, []);
    }
  }
});

test('unsafe settings are refused: test mode in production without testers, bad key, weak or shared secrets, shared or powerful database accounts', () => {
  const bad = [{ NODE_ENV: 'production' }, { RAZORPAY_TEST_KEY_ID: 'nonsense' }, { RAZORPAY_TEST_KEY_ID: '' }, { RAZORPAY_TEST_KEY_SECRET: '' }, { RAZORPAY_TEST_WEBHOOK_SECRET: '' }, { RAZORPAY_TEST_WEBHOOK_SECRET: 'short' },
    { RAZORPAY_TEST_WEBHOOK_SECRET: GOOD.RAZORPAY_TEST_KEY_SECRET }, { PAY_DB_USER: 'hado' }, { PAY_DB_USER: 'ROOT' }, { PAY_DB_USER: 'ro' }, { PAY_DB_USER: '' }, { PAY_DB_SERVER_PUBLIC_KEY: '' }];
  for (const b of bad) assert.equal(problems({ ...GOOD, ...b }).length > 0, true, JSON.stringify(b));
});

test('database account: anything beyond the two payment tables keeps payments off', () => {
  const G = (p, on = '`x`.`auctionhub_payment_orders`') => `GRANT ${p} ON ${on} TO \`pay\`@\`localhost\``;
  const fine = [G('USAGE', '*.*'), G('SELECT, INSERT, UPDATE (`status`, `paid_at`)'), G('SELECT, INSERT', '`x`.`auctionhub_payment_events`')];
  assert.deepEqual(findPaymentGrantProblems(fine, 'x'), []);
  for (const g of [G('ALL PRIVILEGES', '*.*'), G('SELECT', '`x`.*'), G('SELECT', '`x`.`users`'), G('SELECT', '`y`.`auctionhub_payment_orders`'), G('DELETE'), G('UPDATE'), G('UPDATE (`amount_paise`)'),
    G('UPDATE', '`x`.`auctionhub_payment_events`'), `${G('SELECT')} WITH GRANT OPTION`, 'GRANT `dba`@`%` TO `pay`@`localhost`']) {
    assert.ok(findPaymentGrantProblems([...fine, g], 'x').length, g);
  }
});

test('gateway: the real SDK sends the server-side amount; errors keep only a status and code', async () => {
  const seen = [];
  const rzpApi = express(); rzpApi.use(express.json());
  rzpApi.use((req, res) => {
    seen.push({ method: req.method, url: req.url, body: req.body, auth: req.get('authorization') });
    if (req.method === 'POST') return res.json({ id: 'order_Stand0001', amount: req.body.amount, currency: 'INR' });
    return res.status(400).json({ error: { code: 'BAD_REQUEST_ERROR', description: 'private detail' } });
  });
  const server = await new Promise((r) => { const s = rzpApi.listen(0, '127.0.0.1', () => r(s)); });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const gw = createRazorpayGateway(readPaymentsConfig(GOOD), { baseURL });
  const order = { amount: 1100, currency: 'INR', receipt: 'ahp_x', notes: { plan: 't1' } };
  assert.equal((await gw.createOrder(order)).id, 'order_Stand0001');
  assert.equal(seen[0].url, '/v1/orders'); assert.deepEqual(seen[0].body, order);
  const clean = (e) => { assert.equal(e.code, 'RAZORPAY_ERROR'); assert.doesNotMatch(JSON.stringify({ ...e, m: e.message, s: e.stack }), /private detail|key-secret/); return true; };
  await assert.rejects(gw.fetchPayment('pay_Stand0001'), (e) => clean(e) && e.providerStatus === 400 && e.providerCode === 'BAD_REQUEST_ERROR');
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await assert.rejects(gw.fetchPayment('pay_Stand0001'), (e) => clean(e) && e.providerCode === 'NO_RESPONSE');
  assert.equal(gw.verifyWebhookSignature(Buffer.from('x'), 'short'), false);
});

test('pricing says checkout is available only when prices are approved AND payments are ready', async () => {
  const approved = { available: true, pricing: { currency: 'INR', plans: [{ id: 't1', name: 'Test', durationMonths: 1, priceInr: 11 }] } };
  const flag = async (result, ready, sale = true) => (await createPricingSource({ load: async () => result, approved: () => sale, checkoutReady: async () => ready })()).checkoutAvailable;
  assert.equal(await flag(approved, true), true);
  assert.equal(await flag(approved, false), false);
  assert.equal(await flag(approved, true, false), false, 'shown, but PRICING_APPROVED is off');
  assert.equal(await flag({ available: false, reason: 'no_plans' }, true), false);
  // Test mode with named testers: closed to the public, and said so.
  const pub = await createPricingSource({ load: async () => approved, approved: () => true, checkoutReady: async () => 'testers' })();
  assert.equal(pub.checkoutAvailable, false); assert.equal(pub.checkoutRestricted, true);
  assert.equal(await flag(approved, 'open'), true); assert.equal(await flag(approved, 'off'), false);
});

test('the real app: payments are off, and the webhook is mounted before the JSON parser', async () => {
  for (const k of Object.keys(process.env)) if (/^(PAY_|PAYMENTS_|RAZORPAY_|DB_)/.test(k)) delete process.env[k];
  const { default: app } = await import('../src/app.js');
  const broken = (url) => request(app).post(url).set('Content-Type', 'application/json').send('{ not json');
  assert.equal((await broken('/api/payments/webhook')).body.code, 'PAYMENTS_UNAVAILABLE', 'body not parsed first');
  assert.equal((await broken('/api/payments/orders')).body.code, 'INVALID_JSON', 'normal routes still use the parser');
  assert.equal((await request(app).post('/api/payments/orders').send({ planId: 't1' })).status, 503);
});

test('migration 007 only alters the two payment tables', () => {
  const read = (n) => readFileSync(new URL(`../migrations/007_auctionhub_payment_mode_refunds.${n}.sql`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((x) => x.trim()).filter(Boolean);
  for (const stmt of [...read('up'), ...read('down')]) {
    assert.match(stmt, /^(ALTER TABLE|UPDATE) auctionhub_payment_(orders|events)\b/);
    assert.doesNotMatch(stmt, /\b(users|payments|auctions|TRUNCATE|DELETE|DROP TABLE|GRANT|REFERENCES)\b/i);
  }
});

test('migration 004 only creates its two tables and never refers to an existing one', () => {
  const read = (n) => readFileSync(new URL(`../migrations/004_auctionhub_payments.${n}.sql`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((s) => s.trim()).filter(Boolean);
  const up = read('up');
  assert.deepEqual(up.map((s) => /^CREATE TABLE (\w+) \(/.exec(s)?.[1]), ['auctionhub_payment_orders', 'auctionhub_payment_events']);
  assert.doesNotMatch(up.join(';'), /\b(REFERENCES|ALTER|DROP|INSERT|DELETE|TRUNCATE|GRANT|users|IF NOT EXISTS)\b/i);
  for (const c of ['razorpay_order_id', 'razorpay_payment_id', 'event_id']) assert.match(up.join(';'), new RegExp(`UNIQUE KEY \\w+ \\(${c}\\)`));
  assert.deepEqual(read('down'), ['DROP TABLE IF EXISTS auctionhub_payment_events', 'DROP TABLE IF EXISTS auctionhub_payment_orders']);
});
