// THE WHOLE SUBSCRIPTION JOURNEY on REAL MySQL (the local throwaway server only: scripts/testdb.mjs, 127.0.0.1:33306),
// in this suite's own new database `ahjourney_test_<random>` with its own three accounts. Never aquection_db; backend/.env is never read.
//
//   Pricing → choose a plan → register / sign in (+ email code for new accounts) → order → Razorpay Checkout →
//   verify / webhook → Premium in Auctions2.0
//
// Real: migrations 001, 004, 005, 006 and 007; the grant SQL from the docs (names swapped); the auth, pricing and payments
// routers over HTTP; bcrypt, JWTs, CSRF, the SDK's signature checks. Stand-ins: Razorpay's servers (orders.create and
// payments.fetch) and the captcha picture. Decision 28 Dec 2026: Premium bought here is read from Auctions2.0's own paid
// orders; the shared users and payments tables are never written by a purchase. This file checks that too.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { TESTDB_HOME, isUp } from '../scripts/testdb.mjs';

const HOST = '127.0.0.1';
const PORT = 33306;
const TAG = randomBytes(4).toString('hex'); // a new database and accounts every run: never one that already exists
const DB = `ahjourney_test_${TAG}`;
const ORIGIN = 'http://localhost:5173';
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const available = await isUp();
const secret = () => randomBytes(24).toString('base64url');
const ACCOUNTS = { ro: { user: `jny_ro_${TAG}`, password: secret() }, auth: { user: `jny_auth_${TAG}`, password: secret() }, pay: { user: `jny_pay_${TAG}`, password: secret() } };
const CAPTCHA = { captchaId: '4f3c0d6e-8b9a-4c1d-9e2f-0a1b2c3d4e5f', captchaAnswer: 'JNY-PASS' };
const hmac = (key, text) => createHmac('sha256', key).update(text).digest('hex');
const springHash = async (pw) => (await bcrypt.hash(pw, 10)).replace(/^\$2b\$/, '$2a$');
const file = (p) => readFile(path.join(BACKEND, p), 'utf8');

// Accounts the other application created: one never verified its email, one has Premium for 10 more days.
const AB = {
  unverified: { id: 1, email: 'ab.unverified@example.invalid', password: 'AuctionBank-Pass1' },
  premium: { id: 2, email: 'ab.premium@example.invalid', password: 'AuctionBank-Pass2' },
};
const NEW = { fullName: 'Divya Krishnan', email: 'divya.new@example.invalid', password: 'Temple-Bells-2027' };

async function sqlBlockAfter(f, heading) {
  const md = (await file(f)).replace(/\r\n/g, '\n');
  const from = md.indexOf(heading);
  assert.ok(from >= 0, `${heading} not found in ${f}`);
  const start = md.indexOf('```sql\n', from) + 7;
  return md.slice(start, md.indexOf('\n```', start));
}
const grantsOf = (sql, docUser, acct) => sql.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((s) => s.trim()).filter((s) => /^GRANT /i.test(s) && s.includes(`'${docUser}'`))
  .map((s) => s.replaceAll('`aquection_db`', `\`${DB}\``).replaceAll('aquection_db.', `${DB}.`).replaceAll(`'${docUser}'@'localhost'`, `'${acct.user}'@'localhost'`));

describe('subscription journey on local MySQL', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let root; let app; let offApp; let rzp; let payCfg; let seq = 0; let mods;
  let usersBefore; let paymentsBefore;
  const one = async (sql, p) => (await root.query(sql, p))[0][0];
  const sharedUsers = () => one(`SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, email, password_hash, IFNULL(full_name,'~'), IFNULL(role,'~'),
    IFNULL(account_type,'~'), IFNULL(plan_expiry_date,'~'), CAST(blocked AS UNSIGNED), IFNULL(CAST(is_email_verified AS UNSIGNED),'~'),
    IFNULL(email_verification_token,'~'), IFNULL(created_at,'~'), copy_count))) fp FROM users WHERE id <= 2`);

  /** Stand-in for Razorpay's servers; signatures are checked by the real SDK with the configured secrets. */
  function fakeRazorpay(real) {
    return {
      ...real, orders: [], payments: new Map(),
      async createOrder(o) { const r = { id: `order_J${String(seq += 1).padStart(8, '0')}`, amount: o.amount, currency: o.currency, sent: o }; this.orders.push(r); return r; },
      async fetchPayment(id) { return this.payments.get(id); },
      pay(order, over = {}) {
        const p = { id: `pay_J${String(seq += 1).padStart(8, '0')}`, order_id: order.razorpayOrderId, amount: order.amount, currency: 'INR', status: 'captured', ...over };
        this.payments.set(p.id, p); return p;
      },
    };
  }

  before(async () => {
    root = await mysql.createConnection({ host: HOST, port: PORT, user: 'root', password: '', multipleStatements: true, dateStrings: true });
    assert.equal(Number((await one('SELECT @@port AS p')).p), PORT, 'must be the local throwaway server');
    await root.query(`DROP DATABASE IF EXISTS \`${DB}\`; CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; USE \`${DB}\`;`);
    await root.query(await file('tests/fixtures/aquection-structure.sql'));
    await root.query(`INSERT INTO users (id, email, password_hash, full_name, role, account_type, plan_expiry_date, blocked, is_verified,
      is_email_verified, email_verification_token, copy_count, created_at, updated_at) VALUES
      (1, ?, ?, 'AB Unverified', 'USER', 'FREE', NULL, 0, 1, 0, '271828', 0, '2026-01-10 10:00:00', '2026-01-10 10:00:00'),
      (2, ?, ?, 'AB Premium', 'USER', 'PREMIUM', NOW(6) + INTERVAL 10 DAY, 0, 1, 1, NULL, 0, '2026-01-11 10:00:00', '2026-01-11 10:00:00')`,
    [AB.unverified.email, await springHash(AB.unverified.password), AB.premium.email, await springHash(AB.premium.password)]);
    await root.query("INSERT INTO payments (id, order_id, status, amount, user_id) VALUES (1, 'order_OtherApp01', 'paid', 99900, 2)");
    for (const m of ['001_auctionhub_auth', '004_auctionhub_payments', '005_auctionhub_pricing_plans', '006_auctionhub_default_plans', '007_auctionhub_payment_mode_refunds']) {
      await root.query(await file(`migrations/${m}.up.sql`));
    }
    await root.query('UPDATE auctionhub_pricing_plans SET is_enabled = 1, is_visible = 1'); // published by a SUPER_ADMIN
    const grants = [
      ...grantsOf(await sqlBlockAfter('docs/dba-requirements.md', '### 2.1 `auctionhub_ro`'), 'auctionhub_ro', ACCOUNTS.ro),
      ...grantsOf(await file('docs/sql/auctionhub_pricing.grants.sql'), 'auctionhub_ro', ACCOUNTS.ro),
      ...grantsOf(await sqlBlockAfter('docs/dba-requirements.md', '### 2.2 `auctionhub_app`'), 'auctionhub_app', ACCOUNTS.auth),
      ...grantsOf(await file('docs/sql/auctionhub_pay.grants.sql'), 'auctionhub_pay', ACCOUNTS.pay),
    ];
    for (const a of Object.values(ACCOUNTS)) {
      await root.query(`DROP USER IF EXISTS '${a.user}'@'localhost'`);
      await root.query(`CREATE USER '${a.user}'@'localhost' IDENTIFIED BY ?`, [a.password]);
    }
    for (const g of grants) await root.query(g);
    usersBefore = await sharedUsers();
    paymentsBefore = (await one('CHECKSUM TABLE payments EXTENDED')).Checksum;

    const key = path.join(TESTDB_HOME, 'data', 'public_key.pem');
    const env = {
      NODE_ENV: 'test', CORS_ORIGIN: ORIGIN,
      DB_HOST: HOST, DB_PORT: String(PORT), DB_NAME: DB, DB_USER: ACCOUNTS.ro.user, DB_PASSWORD: ACCOUNTS.ro.password, DB_SERVER_PUBLIC_KEY: key,
      AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: ACCOUNTS.auth.user, AUTH_DB_PASSWORD: ACCOUNTS.auth.password,
      JWT_ACCESS_SECRET: secret() + secret(), AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
      // A closed local port: the code email fails at once; the code is read from MySQL. Nothing leaves this machine.
      // No SMTP on purpose: registration and login must not depend on it.
      PRICING_APPROVED: 'true',
      PAYMENTS_ENABLED: 'true', PAYMENTS_MODE: 'test', PAYMENTS_TEST_APPROVED: 'true',
      RAZORPAY_TEST_KEY_ID: 'rzp_test_journeyTEST01', RAZORPAY_TEST_KEY_SECRET: secret(), RAZORPAY_TEST_WEBHOOK_SECRET: secret(),
      PREMIUM_VERIFIED_USER_IDS: '2',
      PAY_DB_USER: ACCOUNTS.pay.user, PAY_DB_PASSWORD: ACCOUNTS.pay.password, PAY_DB_SERVER_PUBLIC_KEY: key,
    };
    Object.assign(process.env, env);

    mods = {
      auth: await import('../src/auth/auth.routes.js'),
      me: await import('../src/auth/me.routes.js'),
      pay: await import('../src/payments/payments.routes.js'),
      payCfg: await import('../src/payments/payments.config.js'),
      gateway: await import('../src/payments/razorpay.gateway.js'),
      catalog: await import('../src/catalog/catalog.routes.js'),
      pricing: await import('../src/pricing/pricing.config.js'),
      errors: await import('../src/middleware/errorHandler.js'),
    };
    payCfg = mods.payCfg.readPaymentsConfig();
    assert.deepEqual(payCfg.problems, []);
    rzp = fakeRazorpay(mods.gateway.createRazorpayGateway(payCfg));
    const captcha = mods.auth.sharedCaptcha();
    const realVerify = captcha.verify.bind(captcha);
    captcha.verify = (id, answer) => answer === CAPTCHA.captchaAnswer || realVerify(id, answer);

    const build = (payments) => {
      const a = express();
      a.post('/api/payments/webhook', ...payments.webhook); // before express.json(), as in src/app.js
      a.use(express.json({ limit: '10kb' }));
      a.use('/api/auth', mods.auth.createAuthRouter());
      a.use('/api/me', mods.me.createMeRouter());
      a.use('/api/pricing', mods.catalog.createPricingRouter({ checkoutReady: () => payments.isAvailable() }));
      a.use('/api/payments', payments.router);
      a.use(mods.errors.errorHandler);
      return a;
    };
    app = build(mods.pay.createPayments({ cfg: payCfg, gateway: rzp, log: () => {} }));
    // The same site with online payment OFF (the default): PAYMENTS_ENABLED not set.
    offApp = build(mods.pay.createPayments({ cfg: mods.payCfg.readPaymentsConfig({ ...env, PAYMENTS_ENABLED: '' }), log: () => {} }));
  });

  after(async () => {
    const { closeAuthDb } = await import('../src/auth/authDb.js');
    const { closePaymentsDb } = await import('../src/payments/paymentsDb.js');
    const { getPool } = await import('../src/config/db.js');
    await closeAuthDb(); await closePaymentsDb(); await getPool().end().catch(() => {});
    if (root) {
      await root.query(`DROP DATABASE IF EXISTS \`${DB}\``);
      for (const a of Object.values(ACCOUNTS)) await root.query(`DROP USER IF EXISTS '${a.user}'@'localhost'`);
      await root.end();
    }
  });

  // ---------------------------------------------------------------- a browser: cookies, CSRF, bearer token
  const browser = (target = () => app) => {
    const cookies = new Map(); let token; let csrf;
    const keep = (res) => {
      for (const c of res.headers['set-cookie'] ?? []) {
        const [pair, ...attrs] = c.split(';'); const i = pair.indexOf('=');
        const [k, v] = [pair.slice(0, i), pair.slice(i + 1)];
        if (!v || attrs.some((a) => /expires=Thu, 01 Jan 1970/i.test(a))) cookies.delete(k); else cookies.set(k, v);
      }
      return res;
    };
    const send = async (method, url, body) => {
      if (!csrf) csrf = keep(await request(target()).get('/api/auth/csrf')).body.data.csrfToken;
      let r = request(target())[method](url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf);
      if (cookies.size) r = r.set('Cookie', [...cookies].map(([k, v]) => `${k}=${v}`).join('; '));
      if (token) r = r.set('Authorization', `Bearer ${token}`);
      return keep(await (body === undefined ? r : r.send(body)));
    };
    return {
      send,
      async login(email, password) { const r = await send('post', '/api/auth/login', { email, password, ...CAPTCHA }); token = r.body?.data?.accessToken ?? token; return r; },
      async refresh() { const r = await send('post', '/api/auth/refresh', {}); token = r.body?.data?.accessToken ?? token; return r; },
      get token() { return token; },
    };
  };
  const checkout = async (b, planId) => {
    const r = await b.send('post', '/api/payments/orders', { planId });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data;
  };
  const verifyIn = (b, order, payment) => b.send('post', '/api/payments/verify', { orderId: order.id, paymentId: payment.id, signature: hmac(payCfg.keySecret, `${order.razorpayOrderId}|${payment.id}`) });
  const webhook = (event, payment) => {
    const body = JSON.stringify({ event, payload: { payment: { entity: payment }, ...(event === 'order.paid' ? { order: { entity: { id: payment.order_id } } } : {}) } });
    return request(app).post('/api/payments/webhook').set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', hmac(payCfg.webhookSecret, body)).set('X-Razorpay-Event-Id', `evt_J${seq += 1}`).send(body);
  };
  // Order periods are UTC (ISO with Z); planExpiry is in the other application's clock (here AUTH_LEGACY_TIME_ZONE=SYSTEM).
  const days = (clock) => async (dt) => Number((await one(`SELECT TIMESTAMPDIFF(MINUTE, ${clock}, ?) / 1440 AS d`, [String(dt).replace('T', ' ').replace('Z', '')])).d);
  const daysFromNow = days('UTC_TIMESTAMP(6)');
  const legacyDaysFromNow = days('NOW(6)');
  const monthsBetween = async (a, b) => Number((await one('SELECT TIMESTAMPDIFF(MONTH, ?, ?) AS m', [a, b])).m);
  const orderRow = (receipt) => one('SELECT * FROM auctionhub_payment_orders WHERE receipt = ?', [receipt]);

  let divya; // the new Auctions2.0 member, signed in from step 3 on

  test('1. Pricing: the four default plans with price, original price, discount, duration and features; checkout open', async () => {
    const { data } = (await request(app).get('/api/pricing')).body;
    assert.equal(data.available, true, JSON.stringify(data));
    assert.equal(data.checkoutAvailable, true);
    assert.deepEqual(data.plans.map((p) => [p.id, p.name, p.priceInr, p.originalPriceInr, p.discountPercent, p.durationMonths, p.badge]), [
      ['1-month', '1 Month', 1200, 1500, 20, 1, null],
      ['3-months', '3 Months', 2000, 3500, 43, 3, null],
      ['6-months', '6 Months', 3500, 6000, 42, 6, 'Most Popular'],
      ['1-year', '1 Year', 6000, 12000, 50, 12, null],
    ]);
    for (const p of data.plans) assert.deepEqual(p.features, ['Full auction details', 'Sale notices', 'Past auction information', 'One-time payment, no auto-renewal'], p.id);
  });

  test('2. Choosing a plan while signed out: the order is refused (401) and nothing is stored', async () => {
    const r = await browser().send('post', '/api/payments/orders', { planId: '6-months' });
    assert.equal(r.status, 401);
    assert.equal(Number((await one('SELECT COUNT(*) n FROM auctionhub_payment_orders')).n), 0);
  });

  test('3. New member: register → signed in at once as FREE (no email verification)', async () => {
    divya = browser();
    const reg = await divya.send('post', '/api/auth/register', { ...NEW, confirmPassword: NEW.password, ...CAPTCHA });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    assert.equal(reg.body.data.nextStep, 'LOGIN');
    assert.equal((await divya.send('post', '/api/payments/orders', { planId: '1-month' })).status, 401, 'no session, so no checkout');
    const ok = await divya.login(NEW.email, NEW.password);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.user.accountType, 'FREE');
  });

  test('4. Order: price set by the server from the admin-managed plan; a browser amount or unknown plan is refused', async () => {
    assert.equal((await divya.send('post', '/api/payments/orders', { planId: '6-months', amount: 100 })).status, 400);
    assert.equal((await divya.send('post', '/api/payments/orders', { planId: 'gold-forever' })).body.code, 'UNKNOWN_PLAN');
    const o = await checkout(divya, '6-months');
    assert.equal(o.amount, 350000); assert.equal(rzp.orders.at(-1).sent.amount, 350000);
    assert.deepEqual(o.plan, { id: '6-months', name: '6 Months', durationMonths: 6 });
  });

  test('5. Cancelled (window closed, no payment): order stays pending, no Premium', async () => {
    const o = await checkout(divya, '1-month');
    const status = (await divya.send('get', `/api/payments/orders/${o.id}`)).body.data;
    assert.equal(status.status, 'pending'); assert.equal(status.accessEndsAt, null);
    assert.equal((await divya.refresh()).body.data.user.accountType, 'FREE');
  });

  test('6. Failed payment (webhook payment.failed): order "failed", no Premium', async () => {
    const o = await checkout(divya, '1-month');
    const p = rzp.pay(o, { status: 'failed', error_code: 'BAD_REQUEST_ERROR' });
    assert.equal((await webhook('payment.failed', p)).status, 200);
    assert.equal((await divya.send('get', `/api/payments/orders/${o.id}`)).body.data.status, 'failed');
    assert.equal((await divya.send('post', '/api/payments/verify', { orderId: o.id, paymentId: p.id, signature: hmac(payCfg.keySecret, `${o.razorpayOrderId}|${p.id}`) })).status, 409);
    assert.equal((await divya.refresh()).body.data.user.accountType, 'FREE');
  });

  let firstEnd;
  test('7. Successful payment: verified by the server → Premium for exactly the plan length; shared users row unchanged', async () => {
    const o = await checkout(divya, '1-month');
    const p = rzp.pay(o);
    const r = await verifyIn(divya, o, p);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.data.status, 'paid');
    const row = await orderRow(o.id);
    assert.equal(await monthsBetween(row.access_starts_at, row.access_ends_at), 1);
    firstEnd = r.body.data.accessEndsAt;
    const me = (await divya.refresh()).body.data.user;
    assert.equal(me.accountType, 'PREMIUM');
    assert.ok(Math.abs(await legacyDaysFromNow(me.planExpiry) - await daysFromNow(firstEnd)) < 0.01, 'planExpiry = end of the paid period, in the other app clock');
    const profile = await divya.send('get', '/api/me/profile');
    assert.equal(profile.body.data.accountType, 'PREMIUM');
    assert.deepEqual(await one("SELECT account_type t, plan_expiry_date e FROM users WHERE email = ?", [NEW.email]), { t: 'FREE', e: null }, 'shared users table not written');
  });

  test('8. Duplicates: the same payment again (verify or webhook) and a second payment on a paid order grant nothing more', async () => {
    const [last] = (await root.query("SELECT receipt, razorpay_order_id, razorpay_payment_id, amount_paise FROM auctionhub_payment_orders WHERE status = 'paid' ORDER BY id DESC LIMIT 1"))[0];
    const o = { id: last.receipt, razorpayOrderId: last.razorpay_order_id, amount: Number(last.amount_paise) };
    const same = rzp.payments.get(last.razorpay_payment_id);
    assert.equal((await verifyIn(divya, o, same)).body.data.accessEndsAt, firstEnd);
    assert.equal((await webhook('payment.captured', same)).body.data.outcome, 'already_paid');
    const extra = rzp.pay(o);
    assert.equal((await verifyIn(divya, o, extra)).status, 409, 'a second payment for a paid order is flagged, not granted');
    assert.equal((await webhook('payment.captured', extra)).body.data.outcome, 'extra_payment');
    assert.equal((await orderRow(o.id)).access_ends_at.slice(0, 19), firstEnd.replace('T', ' ').slice(0, 19));
  });

  test('9. Pending (authorised, not yet captured) → shown as pending; the webhook completes it; a renewal follows on', async () => {
    const o = await checkout(divya, '3-months');
    const p = rzp.pay(o, { status: 'authorized' });
    assert.equal((await verifyIn(divya, o, p)).body.data.status, 'pending');
    assert.equal((await divya.send('get', `/api/payments/orders/${o.id}`)).body.data.status, 'pending');
    p.status = 'captured';
    assert.equal((await webhook('payment.captured', p)).body.data.outcome, 'granted');
    const row = await orderRow(o.id);
    assert.equal(row.access_starts_at.slice(0, 19), firstEnd.replace('T', ' ').slice(0, 19), 'starts when the paid month ends');
    assert.equal(await monthsBetween(row.access_starts_at, row.access_ends_at), 3);
    const me = (await divya.refresh()).body.data.user;
    assert.ok(await legacyDaysFromNow(me.planExpiry) > 115, `expiry covers 1 + 3 months (${await legacyDaysFromNow(me.planExpiry)} days)`);
  });

  test('10. Existing AuctionBank member, email never verified: signs in with the old password, buys, becomes Premium', async () => {
    const b = browser();
    const r = await b.login(AB.unverified.email, AB.unverified.password);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.data.user.emailVerified, false);
    const o = await checkout(b, '1-month');
    assert.equal((await verifyIn(b, o, rzp.pay(o))).body.data.status, 'paid');
    assert.equal((await b.refresh()).body.data.user.accountType, 'PREMIUM');
  });

  test('11. Existing AuctionBank Premium, verified by a person (10 days left): the purchase starts after it; its users row is never changed', async () => {
    const b = browser();
    const r = await b.login(AB.premium.email, AB.premium.password);
    assert.equal(r.body.data.user.accountType, 'PREMIUM');
    const o = await checkout(b, '1-month');
    const paid = (await verifyIn(b, o, rzp.pay(o))).body.data;
    const startsIn = await daysFromNow(paid.accessStartsAt);
    assert.ok(startsIn > 9.9 && startsIn < 10.1, `starts after the other app's 10 days (${startsIn})`);
    const me = (await b.refresh()).body.data.user;
    assert.equal(me.accountType, 'PREMIUM');
    assert.ok(await legacyDaysFromNow(me.planExpiry) > 37, 'expiry = 10 days + 1 month');
  });

  test('12. Admin price change: the Pricing page and the next order use it; earlier orders keep what was paid', async () => {
    const paidBefore = (await root.query("SELECT amount_paise a FROM auctionhub_payment_orders WHERE plan_id = '1-month' AND status = 'paid'"))[0].map((x) => Number(x.a));
    await root.query("UPDATE auctionhub_pricing_plans SET price_inr = 1300, version = version + 1 WHERE slug = '1-month'"); // as the admin panel's write
    mods.pricing.invalidatePricing();
    const plan = (await request(app).get('/api/pricing')).body.data.plans.find((p) => p.id === '1-month');
    assert.equal(plan.priceInr, 1300); assert.equal(plan.discountPercent, 13);
    assert.equal((await checkout(divya, '1-month')).amount, 130000);
    assert.deepEqual((await root.query("SELECT amount_paise a FROM auctionhub_payment_orders WHERE plan_id = '1-month' AND status = 'paid'"))[0].map((x) => Number(x.a)), paidBefore);
    await root.query("UPDATE auctionhub_pricing_plans SET price_inr = 1200, version = version + 1 WHERE slug = '1-month'");
    mods.pricing.invalidatePricing();
  });

  test('13. Online payment OFF (the default): plans still listed, checkout closed, every payment endpoint 503', async () => {
    const pricing = (await request(offApp).get('/api/pricing')).body.data;
    assert.equal(pricing.plans.length, 4); assert.equal(pricing.checkoutAvailable, false);
    const b = browser(() => offApp);
    assert.equal((await b.login(NEW.email, NEW.password)).status, 200);
    const r = await b.send('post', '/api/payments/orders', { planId: '1-month' });
    assert.equal(r.status, 503); assert.equal(r.body.code, 'PAYMENTS_UNAVAILABLE');
  });

  test('14. Full refund → Premium ends at the next refresh; a period from another payment stays', async () => {
    const b = browser();
    await b.login(AB.unverified.email, AB.unverified.password);
    const history = (await b.send('get', '/api/payments/orders')).body.data;
    assert.equal(history.length, 1); assert.equal(history[0].status, 'paid'); assert.equal(history[0].mode, 'test');
    const row = await orderRow(history[0].id);
    const p = { ...rzp.payments.get(row.razorpay_payment_id), status: 'refunded', amount_refunded: Number(row.amount_paise) };
    assert.equal((await webhook('refund.processed', p)).body.data.outcome, 'refunded');
    assert.equal((await b.refresh()).body.data.user.accountType, 'FREE');
    assert.equal((await b.send('get', '/api/payments/orders')).body.data[0].status, 'refunded');
    assert.equal((await divya.refresh()).body.data.user.accountType, 'PREMIUM', 'other members unaffected');
  });

  test('15. Not verified → AuctionBank Premium is ignored; after going live, test payments give no Premium', async () => {
    const { createSessionRepository } = await import('../src/auth/session.repository.js');
    const { getAuthPool } = await import('../src/auth/authDb.js');
    const { readAuthConfig } = await import('../src/auth/auth.config.js');
    const type = async (id, e) => { const c = readAuthConfig({ ...process.env, ...e }); return (await createSessionRepository(() => getAuthPool(), { legacyTimeZone: 'SYSTEM', paidModesFor: c.paidModesFor, otherPremiumVerified: c.otherPremiumVerified }).findUserById(id)).accountType; };
    const divyaId = Number((await one('SELECT id FROM users WHERE email = ?', [NEW.email])).id);
    assert.equal(await type(divyaId, {}), 'PREMIUM');
    assert.equal(await type(divyaId, { PAYMENTS_MODE: 'live' }), 'FREE');
    assert.equal(await type(divyaId, { NODE_ENV: 'production', PAYMENT_TESTER_IDS: '999' }), 'FREE', 'not a tester');
    assert.equal(await type(divyaId, { NODE_ENV: 'production', PAYMENT_TESTER_IDS: String(divyaId) }), 'PREMIUM', 'tester');
    await root.query("UPDATE auctionhub_payment_orders SET access_starts_at = access_starts_at - INTERVAL 2 YEAR, access_ends_at = access_ends_at - INTERVAL 2 YEAR WHERE user_id = 2 AND status = 'paid'");
    assert.equal(await type(2, { PREMIUM_VERIFIED_USER_IDS: '' }), 'FREE', 'period over, and the other Premium not verified');
    assert.equal(await type(2, {}), 'PREMIUM', 'verified');
  });

  test('16. The other application\'s users and payments are unchanged after the whole journey', async () => {
    assert.equal((await sharedUsers()).fp, usersBefore.fp);
    assert.equal((await one('CHECKSUM TABLE payments EXTENDED')).Checksum, paymentsBefore);
  });
});
