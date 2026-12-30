// END-TO-END PERSISTENCE: Admin Add/Edit → MySQL → admin panel reads → public site, with NO mocked data layer.
//
// Everything runs on the SEPARATE LOCAL test database (scripts/testdb.mjs: MySQL 8.0.46 on 127.0.0.1:33306,
// database auctionhub_test, the production table structure copied from aquection_db, synthetic rows). Never aquection_db.
//   - Writes go through the app's own default wiring: readWriterConfig() → getWriterPool() → the restricted
//     auctionhub_writer account created from docs/sql/auctionhub_writer.grants.sql (no DELETE).
//   - Reads (admin lists, edit forms, the public API) go through config/db.js as the SELECT-only auctionhub_ro account,
//     with SET SESSION TRANSACTION READ ONLY, exactly as in production.
//   - The only stand-in is the admin sign-in (switched off until approved): a fixed ADMIN session. Approval switches are
//     set in THIS PROCESS ONLY; backend/.env is not read or changed.
// Every check reloads from MySQL (root, local only) and through the HTTP APIs, so nothing here is proven by a mock.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import mysql from 'mysql2/promise';
import { TEST_DB, TESTDB_HOME, WRITER_FILE, exclusive, isUp, reset } from '../scripts/testdb.mjs';

const available = await isUp();
// A skipped describe registers no tests, so a summary would hide that persistence wasn't checked: report it as skipped.
if (!available) test('PERSISTENCE NOT CHECKED: local test DB not running (npm run testdb:up)', { skip: 'local test DB not running' }, () => {});
const ORIGIN = 'http://localhost:5173';
const CSRF = 'e'.repeat(43);
const ADMIN = { id: 11, email: 'e2e.admin@example.invalid', fullName: 'E2E Admin', role: 'ADMIN' };
const MEDIA = 'https://www.madrasauction.com';

describe('admin Add/Edit → MySQL → admin panel → public site (local test database, no mocks)', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let root; let admin; let publicApp; let closePools; let createWriteService; let inTransaction; let release;
  const audits = [];

  before(async () => {
    release = await exclusive();
    await reset();
    const cfg = JSON.parse(await readFile(WRITER_FILE, 'utf8'));
    // Hard stop: this process must only ever talk to the local throwaway server.
    assert.deepEqual([cfg.host, cfg.port, cfg.database], [TEST_DB.host, TEST_DB.port, 'auctionhub_test']);
    for (const k of Object.keys(process.env)) if (/^(DB_|ADMIN_|AUTH_|JWT_|DETAILS_LOGIN_GATE)/.test(k)) delete process.env[k];
    Object.assign(process.env, {
      NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, MEDIA_BASE_URL: MEDIA,
      // These tests check that saved links reach the site; who may see them is covered in noticeProtection and auction.details.
      PREMIUM_ACCESS_REQUIRED: 'false',
      DB_HOST: cfg.host, DB_PORT: String(cfg.port), DB_NAME: cfg.database, DB_USER: TEST_DB.readUser, DB_PASSWORD: cfg.readPassword,
      DB_WRITE_HOST: cfg.host, DB_WRITE_PORT: String(cfg.port), DB_WRITE_NAME: cfg.database,
      DB_WRITE_USER: cfg.user, DB_WRITE_PASSWORD: cfg.password,
      // Both pools pin the server's RSA key (config/dbTransport.js, writerDb.js): never fetched over plain TCP.
      DB_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
      DB_WRITE_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
      ADMIN_MEDIA_HOSTS: 'chennaibankauction.com',
      // Plans, payments and saved auctions read through auctionhub_admin_ro (docs/sql/auctionhub_admin_ro.grants.sql).
      ADMIN_READ_DB_USER: TEST_DB.adminReadUser, ADMIN_READ_DB_PASSWORD: cfg.adminReadPassword,
    });
    // Imported only now, so config/env.js reads the local settings above.
    const { default: app } = await import('../src/app.js');
    const { createAdminRouter } = await import('../src/admin/admin.routes.js');
    const { readAdminConfig } = await import('../src/admin/admin.config.js');
    const { readAdminAuthConfig } = await import('../src/adminAuth/adminAuth.config.js');
    const { errorHandler } = await import('../src/middleware/errorHandler.js');
    const { getPool } = await import('../src/config/db.js');
    const { getWriterPool, readWriterConfig } = await import('../src/admin/writerDb.js');
    const { getAdminReadPool, readAdminReadConfig } = await import('../src/admin/adminReadDb.js');
    ({ createWriteService } = await import('../src/admin/admin.write.service.js'));
    ({ inTransaction } = await import('../src/admin/admin.write.repository.js'));
    publicApp = app;
    admin = express();
    admin.use(express.json());
    admin.use('/api/admin', createAdminRouter({
      adminAuthService: { authenticate: async (t) => { if (t !== 'ok') throw Object.assign(new Error('x'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' }); return { admin: ADMIN, mustChangePassword: false, session: {} }; } },
      adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
      adminCfg: { ...readAdminConfig(), panelApproved: true, writesApproved: true },
      checks: { registration: async () => [], passwordReset: async () => [] },
      audit: (e) => audits.push(e), log: () => {},
    }));
    admin.use(errorHandler);
    closePools = async () => { await getPool().end().catch(() => {}); await getWriterPool(readWriterConfig()).end().catch(() => {});
      await getAdminReadPool(readAdminReadConfig()).end().catch(() => {}); };
    root = await mysql.createConnection({ host: cfg.host, port: cfg.port, database: cfg.database, user: 'root', password: '', dateStrings: true });
  });
  after(async () => { await closePools?.(); await root?.end(); await release?.(); });

  const send = (method, url, body) => request(admin)[method](`/api/admin${url}`)
    .set('Cookie', ['ah_admin=ok', `ah_csrf=${CSRF}`]).set('X-CSRF-Token', CSRF).set('Origin', ORIGIN).send(body);
  const read = (url) => request(admin).get(`/api/admin${url}`).set('Cookie', ['ah_admin=ok']);
  const pub = (url) => request(publicApp).get(`/api/${url}`);
  const one = async (sql, p) => (await root.query(sql, p))[0][0];
  const count = async (table) => Number((await one(`SELECT COUNT(*) AS n FROM ${table}`)).n);
  const AUCTION = {
    title: 'TESTE2E Independent house, Velachery', bankName: 'Indian Bank', city: 'Chennai', propertyType: 'Independent House',
    reservePrice: '7500000', emdAmount: '750000', auctionDate: '2027-05-20T11:00', emdLastDate: '2027-05-19T17:00',
    locality: 'Velachery', imageUrl: '/uploads/e2e-house.jpg', noticeUrl: '/uploads/e2e-house-notice.pdf', listed: true,
  };
  let auctionId; let blogId;

  test('the session reports saving available: role ADMIN, writes approved, writer account ready', async () => {
    const res = await read('/session');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const s = JSON.stringify(res.body.data);
    assert.match(s, /"writes":true/);
    assert.match(s, /"writerReady":true/);
    assert.match(s, /"delete":false/);
  });

  test('Auctions → INSERT into `auctions`; reload from MySQL, admin list, edit form and the public site all show it', async () => {
    const before = await count('auctions');
    const res = await send('post', '/auctions', AUCTION);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    auctionId = res.body.data.id;
    assert.equal(await count('auctions'), before + 1);
    const row = await one('SELECT * FROM auctions WHERE id = ?', [auctionId]);
    assert.equal(row.title, AUCTION.title);
    assert.equal(row.reserve_price, '7500000.00');
    assert.equal(row.auction_date, '2027-05-20 11:00:00.000000');
    assert.equal(row.created_by_email, ADMIN.email);
    assert.match(row.property_id, /^INDI\d{11}$/);
    // The main image/notice live on the auctions row only, like most live rows (read-only check, 25 Dec 2026: 163 of 6,550
    // main images and 2,252 of 9,171 notices are mirrored). Gallery rows are only added from the Images/Notices forms.
    assert.equal((await one('SELECT COUNT(*) AS n FROM auction_images WHERE auction_id = ?', [auctionId])).n, 0);
    assert.equal((await one('SELECT COUNT(*) AS n FROM auction_notices WHERE auction_id = ?', [auctionId])).n, 0);

    const list = await read('/auctions?q=TESTE2E');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(list.body.data.some((a) => a.id === auctionId), 'admin list shows the new auction');
    const rec = await read(`/auctions/${auctionId}/record`);
    assert.equal(rec.body.data.values.title, AUCTION.title);

    const detail = await pub(`auctions/${auctionId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.title, AUCTION.title);
    assert.ok(JSON.stringify(detail.body.data).includes(`${MEDIA}/uploads/e2e-house.jpg`), 'public page shows the image');
    const publicList = await pub('auctions?q=TESTE2E');
    assert.ok(publicList.body.data.some((a) => a.id === auctionId), 'public listing shows the published auction');
  });

  test('an unlisted new auction is saved and visible in the admin panel, but not on the public site', async () => {
    const res = await send('post', '/auctions', { ...AUCTION, title: 'TESTE2E Unlisted plot, Tambaram', listed: false, imageUrl: undefined, noticeUrl: undefined });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await one('SELECT is_active FROM auctions WHERE id = ?', [res.body.data.id])).is_active[0], 0);
    assert.ok((await read('/auctions?q=TESTE2E')).body.data.some((a) => a.id === res.body.data.id));
    assert.equal((await pub(`auctions/${res.body.data.id}`)).status, 404);
  });

  test('duplicate auction (same bank, title, auction date) → 409 ADMIN_DUPLICATE_AUCTION; two identical saves at once → one row', async () => {
    const before = await count('auctions');
    const dup = await send('post', '/auctions', AUCTION);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ADMIN_DUPLICATE_AUCTION');
    assert.equal(await count('auctions'), before);
    const twin = { ...AUCTION, title: 'TESTE2E Double-click flat, Adyar', imageUrl: undefined, noticeUrl: undefined };
    const results = await Promise.all([send('post', '/auctions', twin), send('post', '/auctions', twin)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await one('SELECT COUNT(*) AS n FROM auctions WHERE title = ?', [twin.title])).n, 1);
  });

  test('validation errors → 400 with field details and nothing inserted', async () => {
    const before = await count('auctions');
    const missing = await send('post', '/auctions', { title: 'abc', reservePrice: '-5' });
    assert.equal(missing.status, 400);
    const fields = missing.body.details.map((d) => d.field);
    for (const f of ['title', 'bankName', 'city', 'propertyType', 'auctionDate']) assert.ok(fields.includes(f), `${f} reported`);
    const rule = await send('post', '/auctions', { ...AUCTION, title: 'TESTE2E EMD after auction', emdLastDate: '2027-06-01T10:00' });
    assert.equal(rule.status, 400);
    assert.ok(rule.body.details.some((d) => d.field === 'emdLastDate'));
    const unknown = await send('post', '/auctions', { ...AUCTION, title: 'TESTE2E Extra field', createdByEmail: 'x@y.z' });
    assert.equal(unknown.status, 400);
    assert.equal(await count('auctions'), before);
    assert.equal((await send('post', '/blogs', { title: 'x', content: '' })).status, 400);
    assert.equal((await send('post', `/auctions/${auctionId}/images`, { url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await send('post', `/auctions/${auctionId}/notices`, { url: 'https://evil.example.com/n.pdf' })).status, 400);
  });

  test('Auctions edit → UPDATE of that row only; publish/unpublish reach the public site immediately', async () => {
    const other = await one('SELECT * FROM auctions WHERE id = 1');
    const v = (await read(`/auctions/${auctionId}/record`)).body.data.version;
    const res = await send('patch', `/auctions/${auctionId}`, { version: v, changes: { reservePrice: '7100000', locality: 'Velachery Main Road' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await one('SELECT reserve_price, locality, title FROM auctions WHERE id = ?', [auctionId]);
    assert.deepEqual([row.reserve_price, row.locality, row.title], ['7100000.00', 'Velachery Main Road', AUCTION.title]);
    assert.deepEqual(await one('SELECT * FROM auctions WHERE id = 1'), other, 'no other row changed');
    assert.equal((await pub(`auctions/${auctionId}`)).body.data.locality, 'Velachery Main Road');

    const v2 = (await read(`/auctions/${auctionId}/record`)).body.data.version;
    assert.equal((await send('patch', `/auctions/${auctionId}`, { version: v2, changes: { listed: false } })).status, 200);
    assert.equal((await pub(`auctions/${auctionId}`)).status, 404, 'unpublished → gone from the public site');
    const v3 = (await read(`/auctions/${auctionId}/record`)).body.data.version;
    assert.equal((await send('patch', `/auctions/${auctionId}`, { version: v3, changes: { listed: true } })).status, 200);
    assert.equal((await pub(`auctions/${auctionId}`)).status, 200, 'published again → back on the public site');
    assert.equal((await send('patch', `/auctions/${auctionId}`, { version: v2, changes: { title: 'TESTE2E Stale' } })).status, 409);
  });

  test('Images → INSERT into `auction_images`, edit → UPDATE; admin media and the public gallery show them', async () => {
    const before = await count('auction_images');
    const add = await send('post', `/auctions/${auctionId}/images`, { url: '/uploads/e2e-house-2.jpg' });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(await count('auction_images'), before + 1);
    assert.equal((await send('post', `/auctions/${auctionId}/images`, { url: '/uploads/e2e-house-2.jpg' })).body.code, 'ADMIN_MEDIA_EXISTS');
    const edit = await send('patch', `/auctions/${auctionId}/images`, { from: '/uploads/e2e-house-2.jpg', to: 'https://chennaibankauction.com/uploads/e2e-house-2b.jpg' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(await count('auction_images'), before + 1, 'edit updated the row, did not add one');
    const urls = (await root.query('SELECT image_url FROM auction_images WHERE auction_id = ? ORDER BY image_url', [auctionId]))[0].map((r) => r.image_url);
    assert.deepEqual(urls, ['https://chennaibankauction.com/uploads/e2e-house-2b.jpg']);
    assert.ok(JSON.stringify((await read(`/auctions/${auctionId}/record`)).body.data).includes(urls[0]), 'edit form shows the gallery row');
    const media = await read('/media?q=TESTE2E');
    assert.equal(media.status, 200, JSON.stringify(media.body));
    assert.ok(JSON.stringify(media.body.data).includes(String(auctionId)), 'admin media page lists the auction');
    const gallery = JSON.stringify((await pub(`auctions/${auctionId}`)).body.data);
    assert.ok(gallery.includes('https://chennaibankauction.com/uploads/e2e-house-2b.jpg'), 'public gallery shows the new image');
    assert.equal((await send('post', '/auctions/999999/images', { url: '/uploads/x.jpg' })).status, 404);
  });

  test('Notices → INSERT into `auction_notices`, edit → UPDATE; the public documents list shows them', async () => {
    const before = await count('auction_notices');
    const add = await send('post', `/auctions/${auctionId}/notices`, { url: '/uploads/e2e-corrigendum.pdf' });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(await count('auction_notices'), before + 1);
    const edit = await send('patch', `/auctions/${auctionId}/notices`, { from: '/uploads/e2e-corrigendum.pdf', to: '/uploads/e2e-corrigendum-v2.pdf' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(await count('auction_notices'), before + 1);
    assert.equal((await one('SELECT COUNT(*) AS n FROM auction_notices WHERE auction_id = ? AND notice_url = ?', [auctionId, '/uploads/e2e-corrigendum-v2.pdf'])).n, 1);
    assert.ok(JSON.stringify((await pub(`auctions/${auctionId}`)).body.data.documents).includes(`${MEDIA}/uploads/e2e-corrigendum-v2.pdf`));
  });

  test('Blogs → INSERT into `blogs`, edit → UPDATE; duplicate title → 409; admin list and edit form show it', async () => {
    const before = await count('blogs');
    const res = await send('post', '/blogs', { title: 'TESTE2E Buying at a bank auction', content: 'word '.repeat(420), author: 'AuctionHub', category: 'Guides', isFeatured: false });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    blogId = res.body.data.id;
    assert.equal(await count('blogs'), before + 1);
    const row = await one('SELECT title, author, category, read_time, created_at FROM blogs WHERE id = ?', [blogId]);
    assert.equal(row.title, 'TESTE2E Buying at a bank auction');
    assert.equal(row.read_time, '2 min read');
    const dup = await send('post', '/blogs', { title: 'TESTE2E Buying at a bank auction', content: 'Different text' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ADMIN_DUPLICATE_BLOG');
    assert.equal(await count('blogs'), before + 1);
    const list = await read('/blogs');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(list.body.data.some((b) => b.id === blogId), 'admin blog list shows the new post');
    const form = await read(`/blogs/${blogId}`);
    const edit = await send('patch', `/blogs/${blogId}`, { version: form.body.data.version, changes: { category: 'Buyer guides', isFeatured: true } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const after = await one('SELECT category, is_featured, created_at FROM blogs WHERE id = ?', [blogId]);
    assert.deepEqual([after.category, after.is_featured[0], after.created_at], ['Buyer guides', 1, row.created_at]);
    // The AuctionHub public site has no blog page or blog API: posts reach readers only through the other application.
    assert.equal((await pub('blogs')).status, 404);
  });

  test('database errors → clear responses, nothing half-saved', async () => {
    const failingPool = (code, on = /^INSERT/) => ({ getConnection: async () => ({
      query: async (sql) => { if (on.test(sql)) throw Object.assign(new Error('simulated'), { code }); return [[{ ok: 1 }]]; },
      beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    }) });
    const svc = (code, on) => createWriteService({ getPool: () => failingPool(code, on), readQuery: null, clearCaches: () => {}, audit: () => {} });
    const blog = { title: 'TESTE2E error post', content: 'x' };
    const expect = async (code, status, apiCode) => {
      await assert.rejects(svc(code).createBlog(ADMIN, blog), (e) => e.status === status && (!apiCode || e.code === apiCode), code);
    };
    await expect('ER_LOCK_WAIT_TIMEOUT', 503, 'ADMIN_WRITE_BUSY');
    await expect('ER_LOCK_DEADLOCK', 503, 'ADMIN_WRITE_BUSY');
    await expect('ER_DUP_ENTRY', 409, 'ADMIN_DUPLICATE');
    await expect('ER_TRUNCATED_WRONG_VALUE', 400);
    await expect('ER_DATA_TOO_LONG', 400);
    await expect('ECONNREFUSED', 503, 'ADMIN_WRITER_UNAVAILABLE');
    await expect('ER_TABLEACCESS_DENIED_ERROR', 503, 'ADMIN_WRITER_UNAVAILABLE');
    await assert.rejects(svc('ER_NO_REFERENCED_ROW_2').addMedia(ADMIN, '1', 'images', '/uploads/x.jpg'), (e) => e.status === 404 || e.status === 503);

    // Real lock contention on the real database: another session holds the create lock → the save waits, then gives up cleanly.
    const holder = await mysql.createConnection({ host: TEST_DB.host, port: TEST_DB.port, user: 'root', password: '' });
    try {
      await holder.query("SELECT GET_LOCK('auctionhub_admin_create_blog', 0)");
      const before = await count('blogs');
      const t0 = Date.now();
      const busy = await send('post', '/blogs', { title: 'TESTE2E Waits for the lock', content: 'x' });
      assert.equal(busy.status, 503, JSON.stringify(busy.body));
      assert.equal(busy.body.code, 'ADMIN_WRITE_BUSY');
      assert.ok(Date.now() - t0 >= 9_000);
      assert.equal(await count('blogs'), before);
    } finally { await holder.end(); }
    assert.equal(typeof inTransaction, 'function');
  });

  test('account-data pages read through auctionhub_admin_ro; the public read account cannot see payments or users', async () => {
    for (const p of ['/subscriptions', '/payments/summary', '/payments', '/saved', '/purchases', '/purchases/summary', '/purchases/events?review=true']) {
      const res = await read(p);
      assert.equal(res.status, 200, `${p}: ${JSON.stringify(res.body)}`);
    }
    const cfg = JSON.parse(await readFile(WRITER_FILE, 'utf8'));
    const pin = { serverPublicKey: await readFile(process.env.DB_SERVER_PUBLIC_KEY, 'utf8'), allowPublicKeyRetrieval: false };
    const as = (user, password) => mysql.createConnection({ host: cfg.host, port: cfg.port, database: cfg.database, user, password, ...pin });
    const ro = await as(TEST_DB.readUser, cfg.readPassword);
    const adminRo = await as(TEST_DB.adminReadUser, cfg.adminReadPassword);
    try {
      for (const sql of ['SELECT id FROM payments', 'SELECT id FROM users', 'SELECT user_id FROM user_saved_auctions']) {
        await assert.rejects(ro.query(sql), /denied/, `auctionhub_ro: ${sql}`);
      }
      for (const sql of ['SELECT customer_email FROM payments', 'SELECT email FROM users', 'SELECT password_hash FROM users',
        'SELECT description FROM auctions', "UPDATE auctions SET title = 'x' WHERE id = 1", 'DELETE FROM payments']) {
        await assert.rejects(adminRo.query(sql), /denied/, `auctionhub_admin_ro: ${sql}`);
      }
    } finally { await ro.end(); await adminRo.end(); }
  });

  test('catalog and facets count exactly what the public listings return, including just-saved auctions', async () => {
    const total = async (qs) => (await pub(`auctions?${qs}`)).body.meta.total;
    const cat = (await pub('catalog')).body.data;
    assert.equal(cat.totals.count, await total('status=all'), 'catalogue total = listed auctions');
    for (const h of cat.hubs) assert.equal(h.count, await total(`status=all&category=${h.category}`), h.slug);
    for (const qs of ['status=all', 'status=upcoming', 'status=all&category=property', 'status=all&q=TESTE2E', 'status=all&city=Chennai']) {
      const fa = (await pub(`catalog/facets?${qs}`)).body.data;
      assert.equal(fa.total, await total(qs), qs);
      for (const c of fa.cities) assert.equal(c.count, await total(`${qs.replace(/&?city=[^&]*/, '')}&city=${encodeURIComponent(c.value)}`), `${qs} city ${c.value}`);
    }
    // Residential subtype counts = what ticking that subtype returns, with the other filters kept.
    for (const qs of ['status=all', 'status=upcoming&category=residential', 'status=all&city=Chennai', 'status=all&subtype=duplex']) {
      const fa = (await pub(`catalog/facets?${qs}`)).body.data;
      assert.deepEqual(fa.residentialSubtypes.map((t) => t.value), ['apartment', 'independent-house', 'duplex'], qs);
      const rest = qs.replace(/&?subtype=[^&]*/, '');
      for (const t of fa.residentialSubtypes) assert.equal(t.count, await total(`${rest}&subtype=${t.value}`), `${qs} subtype ${t.value}`);
    }
    // A newly published auction shows up in the counts straight away (admin saves clear the cache).
    const before = (await pub('catalog')).body.data.totals.count;
    const res = await send('post', '/auctions', { ...AUCTION, title: 'TESTE2E Catalog count check', listed: true, imageUrl: undefined, noticeUrl: undefined });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await pub('catalog')).body.data.totals.count, before + 1);
    // Plans are shown whatever PRICING_APPROVED says (it gates buying only); this database has no plans table (005).
    assert.equal((await pub('pricing')).body.data.available, false, 'no plans table → no prices');
    assert.equal((await pub('pricing')).body.data.reason, 'pricing_not_setup');
    assert.equal((await pub('pricing')).body.data.checkoutAvailable, false);
  });

  test('Delete stays impossible: API 405 for every content table, rows still present', async () => {
    for (const p of [`/auctions/${auctionId}`, `/auctions/${auctionId}/images`, `/auctions/${auctionId}/notices`, `/blogs/${blogId}`]) {
      assert.equal((await send('delete', p)).status, 405, p);
    }
    assert.equal((await one('SELECT COUNT(*) AS n FROM auctions WHERE id = ?', [auctionId])).n, 1);
    assert.ok(audits.some((a) => a.action === 'auction.create') && audits.some((a) => a.action === 'blog.create'));
  });
});
