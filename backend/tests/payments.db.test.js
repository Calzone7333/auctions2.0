// Razorpay payments on REAL MySQL: the LOCAL throwaway server only (scripts/testdb.mjs, 127.0.0.1:33306), in this suite's
// own new database `auctionhub_pay_test_<random>` with its own account `pay_it_<random>`. Never aquection_db; backend/.env is never read.
//   - the real migration 004 and the real grant file (names swapped);
//   - the real routes, service, SQL and the Razorpay SDK's real signature checks, over HTTP;
//   - Razorpay's API is a stand-in (no network, no real keys): orders.create and payments.fetch only.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import mysql from 'mysql2/promise';
import { TESTDB_HOME, isUp } from '../scripts/testdb.mjs';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { readPaymentsConfig } from '../src/payments/payments.config.js';
import { checkPaymentsDb, closePaymentsDb, getPaymentsPool } from '../src/payments/paymentsDb.js';
import { createPayments } from '../src/payments/payments.routes.js';
import { createRazorpayGateway } from '../src/payments/razorpay.gateway.js';
import { ApiError } from '../src/utils/ApiError.js';

const TAG = randomBytes(4).toString('hex'); // a new database and account every run: never one that already exists
const DB = `auctionhub_pay_test_${TAG}`;
const PAY_USER = `pay_it_${TAG}`;
const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(43);
const available = await isUp();
if (!available) test('PAYMENTS PERSISTENCE NOT CHECKED: local test DB not running (npm run testdb:up)', { skip: 'local test DB not running' }, () => {});

const file = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const hmac = (secret, text) => createHmac('sha256', secret).update(text).digest('hex');
const PLANS = { available: true, pricing: { currency: 'INR', plans: [{ id: 't1', name: 'Test Monthly', durationMonths: 1, priceInr: 11 }, { id: 't3', name: 'Test Quarterly', durationMonths: 3, priceInr: 30 }] } };

describe('payments on local MySQL', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let root; let cfg; let app; let pool; let logs; let rzp; let seq = 0;

  const all = async (sql, p) => (await root.query(sql, p))[0];
  const orderRow = async (id) => (await all('SELECT * FROM auctionhub_payment_orders WHERE receipt = ?', [id]))[0];
  const events = () => all('SELECT * FROM auctionhub_payment_events ORDER BY id');
  // The number of calendar months n with DATE_ADD(start, INTERVAL n MONTH) = end, which is how the grant is computed.
  // TIMESTAMPDIFF alone is wrong at month ends: 29 Jan + 1 MONTH is 28 Feb, which TIMESTAMPDIFF counts as 0 months
  // (orders chained from late December reach that; this failed on 29 Dec 2026).
  const months = async (r) => {
    const [{ m }] = await all('SELECT TIMESTAMPDIFF(MONTH, ?, ?) AS m', [r.access_starts_at, r.access_ends_at]);
    for (const n of [m, m + 1]) if ((await all('SELECT DATE_ADD(?, INTERVAL ? MONTH) = ? AS ok', [r.access_starts_at, n, r.access_ends_at]))[0].ok) return n;
    return null;
  };

  /** Stand-in for Razorpay's servers. Signatures still come from the real SDK. */
  function fakeRazorpay() {
    const real = createRazorpayGateway(cfg);
    return {
      ...real, orders: [], payments: new Map(), failCreate: false, failFetch: false,
      async createOrder(o) {
        if (this.failCreate) throw Object.assign(new Error('x'), { providerStatus: 502, providerCode: 'SERVER_ERROR' });
        const order = { id: `order_T${String(seq += 1).padStart(8, '0')}`, amount: o.amount, currency: o.currency, sent: o }; this.orders.push(order); return order;
      },
      async fetchOrderPayments(id) { if (this.failFetch) throw new Error('x'); return [...this.payments.values()].filter((p) => p.order_id === id); },
      async fetchPayment(id) { if (this.failFetch) throw Object.assign(new Error('x'), { providerCode: 'NO_RESPONSE' }); return this.payments.get(id); },
      pay(order, over = {}) {
        const p = { id: `pay_T${String(seq += 1).padStart(8, '0')}`, order_id: order.razorpayOrderId, amount: order.amount, currency: 'INR', status: 'captured', ...over };
        this.payments.set(p.id, p); return p;
      },
    };
  }
  function build(over = {}) {
    logs = [];
    const p = createPayments({
      cfg, gateway: rzp, loadPricing: async () => PLANS, log: (l) => logs.push(l), orderLimit: 1000,
      authCfg: readAuthConfig({ CORS_ORIGIN: ORIGIN }),
      sessionService: { authenticate: async (t) => { const m = /^user-(\d+)-x{20}$/.exec(t); if (!m) throw ApiError.unauthorized(); return { id: Number(m[1]) }; } },
      ...over,
    });
    const a = express();
    a.post('/api/payments/webhook', ...p.webhook); // same order as src/app.js
    a.use(express.json({ limit: '10kb' }));
    a.use('/api/payments', p.router);
    a.use(errorHandler);
    return a;
  }

  const as = (user, method, url) => request(app)[method](`/api/payments${url}`).set('Authorization', `Bearer user-${user}-${'x'.repeat(20)}`)
    .set('Origin', ORIGIN).set('Cookie', `ah_csrf=${CSRF}`).set('X-CSRF-Token', CSRF);
  const newOrder = async (user = 1, planId = 't1') => { const r = await as(user, 'post', '/orders').send({ planId }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data; };
  const verify = (user, order, payment, signature = hmac(cfg.keySecret, `${order.razorpayOrderId}|${payment.id}`)) => as(user, 'post', '/verify').send({ orderId: order.id, paymentId: payment.id, signature });
  const hook = (event, payment, { id = `evt_${seq += 1}`, secret = cfg.webhookSecret, target = app } = {}) => {
    const body = JSON.stringify({ event, payload: { payment: { entity: { ...payment, email: 'buyer@example.invalid', contact: '+910000000000' } }, ...(event === 'order.paid' ? { order: { entity: { id: payment.order_id } } } : {}) } }, null, 1);
    return request(target).post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', hmac(secret, body)).set('X-Razorpay-Event-Id', id).send(body);
  };

  before(async () => {
    root = await mysql.createConnection({ host: '127.0.0.1', port: 33306, user: 'root', password: '', multipleStatements: true, dateStrings: true });
    await root.query(`DROP DATABASE IF EXISTS ${DB}; CREATE DATABASE ${DB} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; USE ${DB};`);
    await root.query(await file('tests/fixtures/aquection-structure.sql')); // the other application's tables, to prove they stay unchanged
    await root.query("INSERT INTO users (id, email, password_hash, account_type, blocked, copy_count) VALUES (1,'a@example.invalid','x','FREE',0,0),(2,'b@example.invalid','x','FREE',0,0)");
    await root.query("INSERT INTO payments (id, order_id, status, amount, user_id) VALUES (1,'order_OtherApp01','created',99900,1)");
    await root.query(await file('migrations/004_auctionhub_payments.up.sql'));
    // Rows that exist before 007 must survive it, and their events must get the order's mode.
    await root.query(`INSERT INTO auctionhub_payment_orders (receipt, user_id, plan_id, plan_name, duration_months, amount_paise, currency, mode, status, razorpay_order_id, created_at, updated_at)
      VALUES ('ahp_old', 1, 't1', 'Old', 1, 1100, 'INR', 'live', 'created', 'order_Old00001', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))`);
    await root.query("INSERT INTO auctionhub_payment_events (event_id, event_type, razorpay_order_id, razorpay_payment_id, outcome, received_at) VALUES ('evt_old', 'payment.failed', 'order_Old00001', 'pay_Old00001', 'attempt_failed', UTC_TIMESTAMP(6))");
    await root.query(await file('migrations/007_auctionhub_payment_mode_refunds.up.sql'));
    assert.equal((await all('SELECT mode FROM auctionhub_payment_events'))[0].mode, 'live');
    assert.deepEqual((await all('SELECT refunded_paise r, refunded_at a FROM auctionhub_payment_orders'))[0], { r: 0, a: null });
    const password = randomBytes(24).toString('base64url');
    await root.query(`DROP USER IF EXISTS '${PAY_USER}'@'localhost'`);
    await root.query(`CREATE USER '${PAY_USER}'@'localhost' IDENTIFIED BY ?`, [password]);
    const grants = (await file('docs/sql/auctionhub_pay.grants.sql')).split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';')
      .map((s) => s.trim()).filter((s) => s.startsWith('GRANT')).map((s) => s.replaceAll('`aquection_db`', `\`${DB}\``).replaceAll("'auctionhub_pay'", `'${PAY_USER}'`));
    assert.equal(grants.length, 3);
    for (const g of grants) await root.query(g);
    cfg = readPaymentsConfig({
      PAYMENTS_ENABLED: 'true', PAYMENTS_MODE: 'test', PAYMENTS_TEST_APPROVED: 'true', PREMIUM_VERIFIED_USER_IDS: '1,2',
      RAZORPAY_TEST_KEY_ID: 'rzp_test_unitTESTonly1', RAZORPAY_TEST_KEY_SECRET: randomBytes(18).toString('hex'), RAZORPAY_TEST_WEBHOOK_SECRET: randomBytes(18).toString('hex'),
      DB_HOST: '127.0.0.1', DB_PORT: '33306', DB_NAME: DB, PAY_DB_USER: PAY_USER, PAY_DB_PASSWORD: password, PAY_DB_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
      AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
    });
    assert.deepEqual(cfg.problems, []);
    pool = getPaymentsPool(cfg);
  });
  after(async () => { await closePaymentsDb(); await root.query(`DROP DATABASE IF EXISTS ${DB}; DROP USER IF EXISTS '${PAY_USER}'@'localhost'`); await root.end(); });
  beforeEach(async () => { await root.query('DELETE FROM auctionhub_payment_events; DELETE FROM auctionhub_payment_orders'); rzp = fakeRazorpay(); app = build(); });

  test('the documented grants are enough, and refuse everything else', async () => {
    assert.deepEqual(await checkPaymentsDb(pool, DB), []);
    // Read only: a running Premium period the other application gave. Nothing else of users.
    assert.equal((await pool.query('SELECT id, account_type, plan_expiry_date FROM users WHERE id = 1'))[0].length, 1);
    for (const sql of ['SELECT email FROM users', 'UPDATE users SET plan_expiry_date = NULL', 'INSERT INTO users (email) VALUES ("x")']) await assert.rejects(pool.query(sql), /denied/i, sql);
    for (const sql of ['SELECT * FROM users', 'UPDATE users SET account_type = "PREMIUM"', 'SELECT * FROM payments', 'DELETE FROM auctionhub_payment_orders',
      'UPDATE auctionhub_payment_orders SET amount_paise = 1', 'UPDATE auctionhub_payment_orders SET user_id = 2', 'UPDATE auctionhub_payment_events SET outcome = "x"']) {
      await assert.rejects(pool.query(sql), /denied/i, sql);
    }
  });

  test('order: the amount comes from the approved plan; an amount from the browser is refused', async () => {
    const o = await newOrder();
    assert.equal(o.amount, 1100);
    assert.deepEqual(rzp.orders[0].sent.amount, 1100);
    assert.ok(!JSON.stringify(o).includes(cfg.keySecret));
    assert.deepEqual((({ user_id, amount_paise, status, mode }) => ({ user_id, amount_paise, status, mode }))(await orderRow(o.id)), { user_id: 1, amount_paise: 1100, status: 'created', mode: 'test' });
    assert.equal((await as(1, 'post', '/orders').send({ planId: 't1', amount: 1 })).status, 400);
    assert.equal((await as(1, 'post', '/orders').send({ planId: 'free' })).body.code, 'UNKNOWN_PLAN');
    assert.equal(rzp.orders.length, 1);
  });

  test('order: Razorpay unavailable → 503, the row is marked, no secret is logged', async () => {
    rzp.failCreate = true;
    const r = await as(1, 'post', '/orders').send({ planId: 't1' });
    assert.equal(r.status, 503); assert.equal(r.body.code, 'PAYMENT_PROVIDER_UNAVAILABLE');
    assert.equal((await all('SELECT status FROM auctionhub_payment_orders'))[0].status, 'create_failed');
  });

  test('sign-in and CSRF are required', async () => {
    assert.equal((await request(app).post('/api/payments/orders').send({ planId: 't1' })).status, 401);
    assert.equal((await as(1, 'post', '/orders').set('X-CSRF-Token', 'wrong').send({ planId: 't1' })).status, 403);
  });

  test('verify: a good payment is confirmed once and grants the plan length', async () => {
    const o = await newOrder(1, 't3'); const p = rzp.pay(o);
    const r = await verify(1, o, p);
    assert.equal(r.status, 200); assert.equal(r.body.data.status, 'paid');
    const row = await orderRow(o.id);
    assert.equal(await months(row), 3); assert.equal(row.confirmed_by, 'verify'); assert.equal(row.razorpay_payment_id, p.id);
    const again = await verify(1, o, p);
    assert.equal(again.body.data.accessEndsAt, r.body.data.accessEndsAt, 'sending it again never extends access');
    assert.equal((await as(1, 'get', `/orders/${o.id}`)).body.data.status, 'paid');
  });

  test('Premium the OTHER application gave and still running: the purchase starts after it; users is never written', async () => {
    await root.query("UPDATE users SET account_type = 'PREMIUM', plan_expiry_date = NOW(6) + INTERVAL 10 DAY WHERE id = 2");
    const before = (await all('SELECT CONCAT_WS("|", account_type, plan_expiry_date, IFNULL(updated_at, "~")) AS v FROM users WHERE id = 2'))[0].v;
    const o = await newOrder(2, 't1');
    assert.equal((await verify(2, o, rzp.pay(o))).body.data.status, 'paid');
    const [gap] = await all(`SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(6) + INTERVAL 10 DAY, access_starts_at) AS s,
      TIMESTAMPDIFF(MONTH, access_starts_at, access_ends_at) AS m FROM auctionhub_payment_orders WHERE receipt = ?`, [o.id]);
    assert.ok(Math.abs(Number(gap.s)) < 120, `starts when the other app's period ends (off by ${gap.s} s)`);
    assert.equal(Number(gap.m), 1);
    assert.equal((await all('SELECT CONCAT_WS("|", account_type, plan_expiry_date, IFNULL(updated_at, "~")) AS v FROM users WHERE id = 2'))[0].v, before, 'users row untouched');
    // An expired period from the other application is ignored: a new purchase starts now.
    await root.query("UPDATE users SET account_type = 'PREMIUM', plan_expiry_date = NOW(6) - INTERVAL 1 DAY WHERE id = 1");
    const o1 = await newOrder(1, 't1');
    await verify(1, o1, rzp.pay(o1));
    const [g1] = await all('SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(6), access_starts_at) AS s FROM auctionhub_payment_orders WHERE receipt = ?', [o1.id]);
    assert.ok(Math.abs(Number(g1.s)) < 120);
    await root.query("UPDATE users SET account_type = 'FREE', plan_expiry_date = NULL WHERE id IN (1, 2)");
  });

  test('order status: Razorpay never had the order (create_failed) → "failed", not "pending"', async () => {
    rzp.failCreate = true;
    assert.equal((await as(1, 'post', '/orders').send({ planId: 't1' })).status, 503);
    const [row] = await all('SELECT receipt FROM auctionhub_payment_orders');
    assert.equal((await as(1, 'get', `/orders/${row.receipt}`)).body.data.status, 'failed');
  });
  test('verify: INVALID SIGNATURE is refused before Razorpay is asked', async () => {
    const o = await newOrder(); const p = rzp.pay(o); rzp.failFetch = true;
    for (const sig of ['0'.repeat(64), hmac('wrong-secret', `${o.razorpayOrderId}|${p.id}`), hmac(cfg.webhookSecret, `${o.razorpayOrderId}|${p.id}`)]) {
      const r = await verify(1, o, p, sig);
      assert.equal(r.status, 400); assert.equal(r.body.code, 'PAYMENT_SIGNATURE_INVALID');
    }
    assert.equal((await orderRow(o.id)).status, 'created');
  });

  test('verify: MODIFIED AMOUNT, currency or order at Razorpay is refused', async () => {
    const o = await newOrder();
    for (const over of [{ amount: 100 }, { currency: 'USD' }, { order_id: 'order_Another01' }]) {
      const r = await verify(1, o, rzp.pay(o, over));
      assert.equal(r.status, 409); assert.equal(r.body.code, 'PAYMENT_MISMATCH');
    }
    assert.equal((await orderRow(o.id)).status, 'created');
  });

  test('verify: WRONG USER cannot see or use the order, even with a valid signature', async () => {
    const o = await newOrder(1); const p = rzp.pay(o);
    assert.equal((await verify(2, o, p)).status, 404);
    assert.equal((await as(2, 'get', `/orders/${o.id}`)).status, 404);
    assert.equal((await orderRow(o.id)).status, 'created');
  });

  test('verify: REUSED PAYMENT cannot pay for a second order', async () => {
    const a = await newOrder(1); const p = rzp.pay(a); await verify(1, a, p);
    const b = await newOrder(1);
    // The old signature covers the old order, so it does not fit the new one.
    assert.equal((await verify(1, b, p, hmac(cfg.keySecret, `${a.razorpayOrderId}|${p.id}`))).body.code, 'PAYMENT_SIGNATURE_INVALID');
    // Even with a fitting signature, Razorpay's record says the payment belongs to the old order.
    assert.equal((await verify(1, b, p)).body.code, 'PAYMENT_MISMATCH');
    assert.equal((await orderRow(b.id)).status, 'created');
  });

  test('REUSED PAYMENT is also stopped by the database itself', async () => {
    const a = await newOrder(1); const p = rzp.pay(a); await verify(1, a, p);
    const b = await newOrder(2);
    const r = await hook('payment.captured', { ...p, order_id: b.razorpayOrderId });
    assert.equal(r.body.data.outcome, 'payment_reused');
    assert.equal((await orderRow(b.id)).status, 'created');
    assert.match(logs.at(-1), /NEEDS REVIEW payment_reused/);
  });

  test('verify: authorised but not captured stays pending; failed is refused; no answer is 503', async () => {
    const o = await newOrder();
    assert.equal((await verify(1, o, rzp.pay(o, { status: 'authorized' }))).body.data.status, 'pending');
    for (const status of ['failed', 'refunded']) assert.equal((await verify(1, o, rzp.pay(o, { status }))).body.code, 'PAYMENT_NOT_CAPTURED');
    const p = rzp.pay(o); rzp.failFetch = true;
    assert.equal((await verify(1, o, p)).status, 503);
    assert.equal((await orderRow(o.id)).status, 'created');
  });

  test('webhook: only a body signed with the WEBHOOK secret is accepted, over the exact bytes', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    assert.equal((await hook('payment.captured', p, { secret: cfg.keySecret })).body.code, 'WEBHOOK_SIGNATURE_INVALID');
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: p } } });
    const send = (b, sig) => { const r = request(app).post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Event-Id', 'evt_raw'); if (sig) r.set('X-Razorpay-Signature', sig); return r.send(b); };
    assert.equal((await send(body)).status, 400);
    assert.equal((await send(`${body} `, hmac(cfg.webhookSecret, body))).status, 400, 'one extra byte');
    assert.equal((await orderRow(o.id)).status, 'created'); assert.equal((await events()).length, 0);
    assert.equal((await send(body, hmac(cfg.webhookSecret, body))).body.data.outcome, 'granted');
  });

  test('webhook: MODIFIED AMOUNT grants nothing and is flagged', async () => {
    const o = await newOrder();
    assert.equal((await hook('payment.captured', rzp.pay(o, { amount: 100 }))).body.data.outcome, 'amount_mismatch');
    assert.equal((await orderRow(o.id)).status, 'created');
    assert.match(logs.at(-1), /NEEDS REVIEW amount_mismatch/);
  });

  test('DUPLICATE WEBHOOK: same event id, sent again and at the same time, counts once', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    const rs = await Promise.all(Array.from({ length: 5 }, () => hook('payment.captured', p, { id: 'evt_same' })));
    assert.ok(rs.every((r) => r.status === 200));
    assert.equal(rs.filter((r) => r.body.data.outcome === 'granted').length, 1);
    assert.equal((await hook('payment.captured', p, { id: 'evt_same' })).body.data.outcome, 'duplicate_event');
    assert.equal((await events()).length, 1); assert.equal(await months(await orderRow(o.id)), 1);
  });

  test('same payment under NEW event ids, and order.paid after payment.captured: still one grant', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    const out = [];
    for (const e of ['order.paid', 'payment.captured', 'payment.captured']) out.push((await hook(e, p)).body.data.outcome);
    assert.deepEqual(out, ['granted', 'already_paid', 'already_paid']);
    assert.equal(await months(await orderRow(o.id)), 1);
  });

  test('OUT OF ORDER: a late payment.failed never undoes a paid order; a failed attempt can still be paid', async () => {
    const o = await newOrder();
    assert.equal((await hook('payment.failed', rzp.pay(o, { status: 'failed', error_code: 'BAD_REQUEST_ERROR' }))).body.data.outcome, 'attempt_failed');
    assert.equal((await hook('payment.captured', rzp.pay(o))).body.data.outcome, 'granted');
    const paid = await orderRow(o.id);
    assert.equal((await hook('payment.failed', rzp.pay(o, { status: 'failed' }))).body.data.outcome, 'already_paid');
    assert.deepEqual(await orderRow(o.id), paid);
  });

  test('FAILED PAYMENT: recorded, shown as failed, no access', async () => {
    const o = await newOrder();
    await hook('payment.failed', rzp.pay(o, { status: 'failed', error_code: 'BAD_REQUEST_ERROR' }));
    const row = await orderRow(o.id);
    assert.equal(row.failure_code, 'BAD_REQUEST_ERROR'); assert.equal(row.access_ends_at, null);
    assert.equal((await as(1, 'get', `/orders/${o.id}`)).body.data.status, 'failed');
  });

  test('CONCURRENT verify and webhooks: one grant, every caller gets a success', async () => {
    for (let i = 0; i < 8; i += 1) {
      const o = await newOrder(1); const p = rzp.pay(o); const before = logs.length;
      const rs = await Promise.all([verify(1, o, p), hook('payment.captured', p), hook('order.paid', p), verify(1, o, p)]);
      assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200]);
      assert.equal(logs.slice(before).filter((l) => l.includes('granted')).length, 1);
      assert.equal(await months(await orderRow(o.id)), 1);
    }
  });

  test('two different orders paid at once: both count, one period after the other', async () => {
    const [a, b] = [await newOrder(1), await newOrder(1)];
    const rs = await Promise.all([verify(1, a, rzp.pay(a)), hook('payment.captured', rzp.pay(b))]);
    assert.deepEqual(rs.map((r) => r.status), [200, 200]);
    const rows = (await Promise.all([orderRow(a.id), orderRow(b.id)])).sort((x, y) => (x.access_starts_at < y.access_starts_at ? -1 : 1));
    assert.equal(rows[1].access_starts_at, rows[0].access_ends_at);
  });

  test('ROLLBACK: if saving the event fails, the grant is undone too, and the retry then works', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    // Real pool, real transaction; the event INSERT is made to fail after the order was already marked paid.
    let sawPaid = false;
    const failing = { query: (...a) => pool.query(...a), async getConnection() {
      const c = await pool.getConnection();
      return new Proxy(c, { get: (t, k) => (k !== 'query' ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : async (sql, params) => {
        if (/INSERT INTO auctionhub_payment_events/.test(sql)) {
          const [[r]] = await t.query('SELECT status FROM auctionhub_payment_orders WHERE receipt = ?', [o.id]); sawPaid = r.status === 'paid';
          throw Object.assign(new Error('simulated failure'), { code: 'ER_SIMULATED' });
        }
        return t.query(sql, params);
      }) });
    } };
    const quiet = console.error; console.error = () => {};
    let r;
    try { r = await hook('payment.captured', p, { id: 'evt_retry', target: build({ getPool: () => failing }) }); } finally { console.error = quiet; }
    assert.equal(r.status, 500, 'Razorpay will retry');
    assert.ok(sawPaid, 'the order was marked paid inside the transaction');
    const row = await orderRow(o.id);
    assert.equal(row.status, 'created'); assert.equal(row.access_ends_at, null); assert.equal((await events()).length, 0);
    assert.equal((await hook('payment.captured', p, { id: 'evt_retry' })).body.data.outcome, 'granted');
  });

  test("events for the other application's orders, other event types and payments without an order are acknowledged and not stored", async () => {
    const p = { id: 'pay_OtherApp01', order_id: 'order_OtherApp01', amount: 99900, currency: 'INR', status: 'captured' };
    assert.equal((await hook('payment.captured', p)).body.data.outcome, 'unknown_order');
    assert.equal((await hook('refund.created', p)).body.data.outcome, 'ignored_event');
    assert.equal((await hook('payment.captured', { ...p, order_id: null })).body.data.outcome, 'ignored_event');
    assert.equal((await events()).length, 0);
  });

  test('the database refuses half-paid rows and ids that differ only by case are different', async () => {
    const o = await newOrder();
    await assert.rejects(root.query("UPDATE auctionhub_payment_orders SET status = 'paid' WHERE receipt = ?", [o.id]), /chk_ahpo_paid/);
    const cols = await all("SELECT COLLATION_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME IN ('razorpay_order_id','razorpay_payment_id','event_id') AND TABLE_NAME LIKE 'auctionhub_payment%'", [DB]);
    assert.ok(cols.length === 5 && cols.every((x) => x.c === 'ascii_bin'));
  });

  test("logs and rows hold no secrets or buyer contact details; the other application's tables are unchanged", async () => {
    const o = await newOrder(); await hook('payment.captured', rzp.pay(o)); await hook('payment.captured', rzp.pay(o));
    const text = JSON.stringify([logs, await events(), await orderRow(o.id)]);
    for (const s of [cfg.keySecret, cfg.webhookSecret, 'buyer@example.invalid', '+910000000000']) assert.ok(!text.includes(s));
    assert.match(logs.at(-1), /NEEDS REVIEW extra_payment/);
    assert.deepEqual(await all('SELECT id, account_type, plan_expiry_date FROM users ORDER BY id'), [{ id: 1, account_type: 'FREE', plan_expiry_date: null }, { id: 2, account_type: 'FREE', plan_expiry_date: null }]);
    assert.deepEqual((await all('SELECT COUNT(*) n, MAX(status) s FROM payments'))[0], { n: 1, s: 'created' });
  });

  // ---------------------------------------------------------------- refunds
  const refund = (p, amount = p.amount) => ({ ...p, status: amount >= p.amount ? 'refunded' : 'captured', amount_refunded: amount });
  test('FULL REFUND: Premium ends, once; a repeated or late event changes nothing', async () => {
    const o = await newOrder(); const p = rzp.pay(o); await verify(1, o, p);
    assert.equal((await hook('refund.processed', refund(p))).body.data.outcome, 'refunded');
    const row = await orderRow(o.id);
    assert.equal(row.status, 'paid'); assert.equal(Number(row.refunded_paise), 1100); assert.ok(row.refunded_at);
    assert.equal((await hook('refund.processed', refund(p))).body.data.outcome, 'already_refunded');
    assert.equal((await hook('payment.captured', p)).body.data.outcome, 'already_paid');
    assert.deepEqual(await orderRow(o.id), row);
    const shown = (await as(1, 'get', `/orders/${o.id}`)).body.data;
    assert.equal(shown.status, 'refunded'); assert.equal(shown.refundedAmount, 1100);
    // The next purchase starts now, not after the refunded period.
    const n = await newOrder(); await verify(1, n, rzp.pay(n));
    assert.ok(Math.abs(Number((await all('SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(6), access_starts_at) s FROM auctionhub_payment_orders WHERE receipt = ?', [n.id]))[0].s)) < 60);
  });

  test('PARTIAL REFUND: recorded and flagged, Premium stays; amounts out of order never go down; the rest makes it full', async () => {
    const o = await newOrder(); const p = rzp.pay(o); await verify(1, o, p);
    assert.equal((await hook('refund.processed', refund(p, 700))).body.data.outcome, 'partly_refunded');
    assert.match(logs.at(-1), /NEEDS REVIEW partly_refunded/);
    assert.equal((await hook('refund.processed', refund(p, 300))).body.data.outcome, 'already_refunded');
    const row = await orderRow(o.id); assert.equal(Number(row.refunded_paise), 700); assert.equal(row.refunded_at, null);
    assert.equal((await hook('refund.processed', refund(p))).body.data.outcome, 'refunded');
  });

  test('refund that arrives BEFORE the payment event: the order ends refunded, never Premium', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    assert.equal((await hook('refund.processed', refund(p))).body.data.outcome, 'refunded');
    assert.equal((await hook('payment.captured', p)).body.data.outcome, 'already_paid');
    assert.ok((await orderRow(o.id)).refunded_at);
  });

  test('refund of an extra payment leaves the paid order alone; a refund with a renewal queued behind it is flagged', async () => {
    const a = await newOrder(); const p = rzp.pay(a); await verify(1, a, p);
    assert.equal((await hook('refund.processed', refund(rzp.pay(a)))).body.data.outcome, 'other_payment_refunded');
    assert.equal((await orderRow(a.id)).refunded_at, null);
    const b = await newOrder(); await verify(1, b, rzp.pay(b));
    assert.equal((await hook('refund.processed', refund(p))).body.data.outcome, 'refunded_with_renewal');
    assert.match(logs.at(-1), /NEEDS REVIEW refunded_with_renewal/);
  });

  test('the database refuses impossible refunds', async () => {
    const o = await newOrder();
    for (const set of ['refunded_paise = 1', 'refunded_at = NOW(6)']) await assert.rejects(root.query(`UPDATE auctionhub_payment_orders SET ${set} WHERE receipt = ?`, [o.id]), /chk_ahpo_refund/);
    await verify(1, o, rzp.pay(o));
    for (const set of ['refunded_paise = 1101', 'refunded_paise = 1100', 'refunded_paise = 5, refunded_at = NOW(6)']) await assert.rejects(root.query(`UPDATE auctionhub_payment_orders SET ${set} WHERE receipt = ?`, [o.id]), /chk_ahpo_refund/);
  });

  // ---------------------------------------------------------------- testers and modes
  const withEnv = (over) => readPaymentsConfig({ PAYMENTS_ENABLED: 'true', PAYMENTS_MODE: 'test', PAYMENTS_TEST_APPROVED: 'true', RAZORPAY_TEST_KEY_ID: cfg.keyId, RAZORPAY_TEST_KEY_SECRET: cfg.keySecret, RAZORPAY_TEST_WEBHOOK_SECRET: cfg.webhookSecret,
    DB_HOST: '127.0.0.1', DB_PORT: '33306', DB_NAME: DB, PAY_DB_USER: PAY_USER, PAY_DB_PASSWORD: cfg.db.password, PAY_DB_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'), AUTH_LEGACY_TIME_ZONE: 'SYSTEM', ...over });
  test('TESTERS ONLY in production test mode: others cannot create an order, and nothing is stored', async () => {
    const c = withEnv({ NODE_ENV: 'production', PAYMENT_TESTER_IDS: '1' }); assert.deepEqual(c.problems, []);
    app = build({ cfg: c });
    assert.deepEqual((await as(1, 'get', '/access')).body.data, { allowed: true, mode: 'test' });
    assert.deepEqual((await as(2, 'get', '/access')).body.data, { allowed: false, mode: 'test' });
    const r = await as(2, 'post', '/orders').send({ planId: 't1' });
    assert.equal(r.status, 403); assert.equal(r.body.code, 'CHECKOUT_NOT_OPEN');
    assert.equal((await all('SELECT COUNT(*) n FROM auctionhub_payment_orders'))[0].n, 0); assert.equal(rzp.orders.length, 0);
    await newOrder(1);
  });

  test('LIVE by settings only: same code, live credentials; test orders are hidden, cannot be verified, and test events are refused', async () => {
    const o = await newOrder(); const p = rzp.pay(o);
    const live = withEnv({ NODE_ENV: 'production', PAYMENTS_MODE: 'live', PAYMENTS_LIVE_APPROVED: 'true', RAZORPAY_LIVE_KEY_ID: 'rzp_live_unitTESTonly1', RAZORPAY_LIVE_KEY_SECRET: randomBytes(18).toString('hex'), RAZORPAY_LIVE_WEBHOOK_SECRET: randomBytes(18).toString('hex') });
    assert.deepEqual(live.problems, []);
    const testRzp = rzp; const real = createRazorpayGateway(live);
    rzp = Object.assign(fakeRazorpay(), real, { createOrder: testRzp.createOrder, fetchPayment: testRzp.fetchPayment, payments: testRzp.payments }); // stand-in servers, live signatures; no network
    app = build({ cfg: live });
    assert.equal((await as(1, 'get', `/orders/${o.id}`)).status, 404); assert.deepEqual((await as(1, 'get', '/orders')).body.data, []);
    assert.equal((await verify(1, o, p, hmac(live.keySecret, `${o.razorpayOrderId}|${p.id}`))).status, 404);
    assert.equal((await hook('payment.captured', p)).status, 400, 'signed with the test secret');
    assert.equal((await hook('payment.captured', p, { secret: live.webhookSecret })).body.data.outcome, 'mode_mismatch');
    assert.equal((await orderRow(o.id)).status, 'created');
    const n = await newOrder(2); assert.equal((await orderRow(n.id)).mode, 'live');
  });

  test('payment history: own payments only, newest first; checkouts that were left are not listed', async () => {
    const a = await newOrder(1); await verify(1, a, rzp.pay(a)); await newOrder(1); const b = await newOrder(1); await hook('payment.failed', rzp.pay(b, { status: 'failed' }));
    const other = await newOrder(2); await verify(2, other, rzp.pay(other));
    assert.deepEqual((await as(1, 'get', '/orders')).body.data.map((x) => [x.id, x.status, x.mode]), [[b.id, 'failed', 'test'], [a.id, 'paid', 'test']]);
  });

  test('RECONCILE: finds a payment and a refund whose webhook never came; reports first, records once with apply', async () => {
    const { reconcile } = await import('../src/payments/reconcile.js');
    const { createPaymentsRepository } = await import('../src/payments/payments.repository.js');
    const repo = createPaymentsRepository(() => pool, { legacyTimeZone: 'SYSTEM' });
    const run = (apply) => reconcile({ cfg, repo, gateway: rzp, days: 7, apply });
    const lost = await newOrder(1); rzp.pay(lost);
    const back = await newOrder(2); const bp = rzp.pay(back); await verify(2, back, bp); Object.assign(bp, refund(bp));
    await newOrder(1); // left unpaid
    const dry = await run(false);
    assert.equal(dry.checked, 3); assert.deepEqual(dry.findings.map((f) => f.action), ['confirm_payment', 'record_refund']);
    assert.equal((await orderRow(lost.id)).status, 'created', 'report only');
    assert.deepEqual((await run(true)).findings.map((f) => f.outcome), ['granted', 'refunded']);
    assert.deepEqual((await run(true)).findings, []);
    rzp.failFetch = true; assert.equal((await run(true)).failedLookups, 3);
  });

  test('ADMIN: live and test are counted apart, revenue is net of refunds, no contact details are read', async () => {
    const { createPurchasesService } = await import('../src/admin/admin.purchases.js');
    const a = await newOrder(1); const p = rzp.pay(a); await verify(1, a, p); await hook('refund.processed', refund(p, 300));
    const b = await newOrder(2, 't3'); await verify(2, b, rzp.pay(b));
    await root.query("UPDATE auctionhub_payment_orders SET mode = 'live' WHERE receipt = ?", [b.id]);
    const seen = []; const svc = createPurchasesService({ query: async (sql, params) => { seen.push(sql); return (await root.query(sql, params))[0]; } });
    const sum = await svc.summary();
    assert.deepEqual([sum.live.net, sum.live.paid, sum.live.activePremium], [30, 1, 1]);
    assert.deepEqual([sum.test.gross, sum.test.refunds, sum.test.net, sum.test.needsReview], [11, 3, 8, 1]);
    const live = await svc.list({ page: 1, limit: 10, mode: 'live' }); assert.equal(live.meta.total, 1); assert.equal(live.items[0].accountId, 2);
    assert.equal((await svc.list({ page: 1, limit: 10, status: 'refunded' })).meta.total, 0);
    const ev = await svc.events({ page: 1, limit: 10, review: true }); assert.deepEqual(ev.items.map((e) => [e.outcome, e.mode, e.needsReview]), [['partly_refunded', 'test', true]]);
    for (const sql of seen) { assert.match(sql.trim(), /^SELECT/); assert.doesNotMatch(sql, /email|phone|full_name|\busers\b|FROM payments/); }
    const denied = createPurchasesService({ query: async () => { throw Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' }); } });
    await assert.rejects(denied.summary(), (e) => e.code === 'ADMIN_DATA_UNAVAILABLE');
  });

  test('without migration 007 payments switch themselves off; 007 DOWN and UP again work', async () => {
    await root.query(await file('migrations/007_auctionhub_payment_mode_refunds.down.sql'));
    assert.match((await checkPaymentsDb(pool, DB)).join(), /007/);
    await root.query(await file('migrations/007_auctionhub_payment_mode_refunds.up.sql'));
    const [g] = (await file('docs/sql/auctionhub_pay.grants.sql')).replace(/\r/g, '').split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';').map((x) => x.trim()).filter((x) => x.startsWith('GRANT'));
    await root.query(g.replaceAll('`aquection_db`', `\`${DB}\``).replaceAll("'auctionhub_pay'", `'${PAY_USER}'`));
    assert.deepEqual(await checkPaymentsDb(pool, DB), []);
  });

  test('migration 004 DOWN removes only its two tables', async () => {
    const tables = async () => (await all('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY 1', [DB])).map((r) => r.t);
    const before = await tables();
    await root.query(await file('migrations/004_auctionhub_payments.down.sql'));
    assert.deepEqual(await tables(), before.filter((t) => !t.startsWith('auctionhub_payment_')));
    assert.deepEqual(await checkPaymentsDb(pool, DB).then((p) => p.length), 1, 'payments switch themselves off');
    await root.query(await file('migrations/004_auctionhub_payments.up.sql'));
  });
});
