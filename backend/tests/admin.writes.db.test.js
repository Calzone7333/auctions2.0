// PERSISTENCE: admin Add/Edit through the real HTTP API into the SEPARATE LOCAL test database (scripts/testdb.mjs:
// MySQL 8.0.46 on 127.0.0.1:33306, database auctionhub_test, production table structure, synthetic rows), using the
// restricted writer account created from docs/sql/auctionhub_writer.grants.sql. Never aquection_db.
// Skipped when the local test database isn't running (start it with `npm run testdb:up`).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import mysql from 'mysql2/promise';
import path from 'node:path';
import { TESTDB_HOME, WRITER_FILE, exclusive, isUp, reset } from '../scripts/testdb.mjs';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { createWriteService } from '../src/admin/admin.write.service.js';
import { checkWriter, getWriterPool, readWriterConfig } from '../src/admin/writerDb.js';
import { readDevPreviewConfig } from '../src/admin/devPreview.js';
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const available = await isUp();
// A skipped describe registers no tests, so a summary would hide that persistence wasn't checked: report it as skipped.
if (!available) test('PERSISTENCE NOT CHECKED: local test DB not running (npm run testdb:up)', { skip: 'local test DB not running' }, () => {});
const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(43);
const ADMIN = { id: 7, email: 'ops@example.invalid', fullName: 'Ops', role: 'ADMIN' };

describe('admin Add/Edit persistence (local test database)', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let writer; let root; let app; let cleared = 0; const audits = []; let cfg; let release;

  before(async () => {
    release = await exclusive(); // suites sharing the local test DB take turns
    await reset(); // fresh structure, synthetic rows and a new writer password every run
    cfg = JSON.parse(await readFile(WRITER_FILE, 'utf8'));
    // Hard stop if anything points anywhere but the local throwaway server.
    assert.equal(cfg.host, '127.0.0.1'); assert.equal(cfg.port, 33306); assert.equal(cfg.database, 'auctionhub_test');
    const conn = { host: cfg.host, port: cfg.port, database: cfg.database, dateStrings: true, decimalNumbers: false, supportBigNumbers: true };
    // Same rule as production (writerDb.js): the server's RSA key is pinned, never fetched over plain TCP.
    cfg.serverPublicKeyFile = path.join(TESTDB_HOME, 'data', 'public_key.pem');
    writer = mysql.createPool({ ...conn, user: cfg.user, password: cfg.password, connectionLimit: 4, serverPublicKey: await readFile(cfg.serverPublicKeyFile, 'utf8'), allowPublicKeyRetrieval: false });
    root = await mysql.createConnection({ ...conn, user: 'root', password: '' });
    const service = createWriteService({ getPool: () => writer, readQuery: writer, clearCaches: () => { cleared += 1; }, audit: (e) => audits.push(e) });
    app = express();
    app.use(express.json());
    app.use('/api/admin', createAdminRouter({
      adminAuthService: { authenticate: async (t) => { if (t !== 'ok') throw Object.assign(new Error('x'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' }); return { admin: ADMIN, mustChangePassword: false, session: {} }; } },
      adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
      adminCfg: { isProd: false, panelApproved: true, userDirectoryApproved: false, writesApproved: true },
      adminService: {}, insightsService: {}, checks: { registration: async () => [], passwordReset: async () => [] },
      devPreviewCfg: readDevPreviewConfig({}), devAdminService: {},
      writeService: service, writerCheck: () => checkWriter({ cfg: { ...cfg, problems: [] }, getPool: () => writer }),
      mediaHosts: ['chennaibankauction.com'], log: () => {},
    }));
    app.use(errorHandler);
  });
  after(async () => { await writer?.end(); await root?.end(); await release?.(); });

  const send = (method, path, body) => request(app)[method](`/api/admin${path}`)
    .set('Cookie', ['ah_admin=ok', `ah_csrf=${CSRF}`]).set('X-CSRF-Token', CSRF).set('Origin', ORIGIN).send(body);
  const row = async (sql, params) => (await root.query(sql, params))[0][0];
  const rows = async (sql, params) => (await root.query(sql, params))[0];

  test('the writer account created from the DBA file passes the runtime grant check', async () => {
    assert.deepEqual(await checkWriter({ cfg: { ...cfg, problems: [] }, getPool: () => writer }), []);
  });

  test('the production writer pool (readWriterConfig + getWriterPool, pinned key) connects and passes; root is refused', async () => {
    const env = { DB_WRITE_HOST: cfg.host, DB_WRITE_PORT: String(cfg.port), DB_WRITE_NAME: cfg.database, DB_WRITE_USER: cfg.user,
      DB_WRITE_PASSWORD: cfg.password, DB_WRITE_SERVER_PUBLIC_KEY: cfg.serverPublicKeyFile, DB_USER: 'hado' };
    const prodCfg = readWriterConfig(env);
    assert.deepEqual(prodCfg.problems, []);
    assert.deepEqual(await checkWriter({ cfg: prodCfg }), []);
    await getWriterPool(prodCfg).end();
    assert.match((await checkWriter({ cfg: readWriterConfig({ ...env, DB_WRITE_USER: 'root' }) })).join(), /may not be used/);
  });

  test('Add auction → row persisted with server-set public ID, creator, timestamps; unlisted by default', async () => {
    const res = await send('post', '/auctions', {
      title: 'TEST Added via admin', bankName: 'Canara Bank', city: 'Chennai', propertyType: 'Residential Flat',
      reservePrice: '3,500,000', emdAmount: '350000', auctionDate: '2027-04-01T11:00', emdLastDate: '2027-03-31T17:00',
      imageUrl: '/uploads/new-photo.jpg', description: 'Line one\nLine two',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const id = res.body.data.id;
    const r = await row('SELECT * FROM auctions WHERE id = ?', [id]);
    assert.match(r.property_id, /^CANA\d{11}$/);
    assert.equal(r.created_by_email, ADMIN.email);
    assert.equal(r.created_at, r.updated_at);
    assert.equal(r.is_active[0], 0);
    assert.equal(r.reserve_price, '3500000.00');
    assert.equal(r.auction_date, '2027-04-01 11:00:00.000000');
    assert.equal(r.description, 'Line one\nLine two');
    assert.equal(r.borrower_name, null);
    assert.equal(res.body.data.version, r.updated_at);
    assert.equal(cleared, 1);
    assert.deepEqual(audits.at(-1).action, 'auction.create');
    assert.equal(audits.at(-1).adminId, 7);
  });

  test('Edit auction → only the changed columns and updated_at change; the record endpoint shows it', async () => {
    const before = await row('SELECT * FROM auctions WHERE id = 1');
    const res = await send('patch', '/auctions/1', { version: before.updated_at, changes: { title: 'TEST Listed flat (edited)', reservePrice: '2400000', city: 'Chennai' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.changed.sort(), ['reservePrice', 'title']); // city unchanged → not written
    const after = await row('SELECT * FROM auctions WHERE id = 1');
    assert.equal(after.title, 'TEST Listed flat (edited)');
    assert.equal(after.reserve_price, '2400000.00');
    assert.notEqual(after.updated_at, before.updated_at);
    for (const c of ['property_id', 'created_at', 'created_by_email', 'bank_name', 'city_name', 'emd_amount', 'image_url']) assert.deepEqual(after[c], before[c], c);
    const rec = await request(app).get('/api/admin/auctions/1/record').set('Cookie', ['ah_admin=ok']);
    assert.equal(rec.body.data.values.title, 'TEST Listed flat (edited)');
    assert.equal(rec.body.data.version, after.updated_at);
  });

  test('stale version → 409 and nothing changes; two saves from the same version → exactly one wins', async () => {
    const before = await row('SELECT * FROM auctions WHERE id = 1');
    const stale = await send('patch', '/auctions/1', { version: '2026-01-01 00:00:00.000000', changes: { title: 'Should not save' } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'ADMIN_EDIT_CONFLICT');
    assert.equal((await row('SELECT title FROM auctions WHERE id = 1')).title, before.title);
    const [a, b] = await Promise.all([
      send('patch', '/auctions/1', { version: before.updated_at, changes: { title: 'Race winner A' } }),
      send('patch', '/auctions/1', { version: before.updated_at, changes: { title: 'Race winner B' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  });

  test('rules: a bad EMD is refused; an unrelated edit to a row that already breaks a rule still saves', async () => {
    const r1 = await row('SELECT updated_at FROM auctions WHERE id = 1');
    const bad = await send('patch', '/auctions/1', { version: r1.updated_at, changes: { emdAmount: '99999999' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.details[0].field, 'emdAmount');
    await root.query("UPDATE auctions SET auction_end_date = '2027-02-01 10:00:00' WHERE id = 2"); // local synthetic row: end before start
    const r2 = await row('SELECT updated_at FROM auctions WHERE id = 2');
    const ok = await send('patch', '/auctions/2', { version: r2.updated_at, changes: { locality: 'Anna Nagar' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  test('publish and unpublish are Edit; the row is never removed', async () => {
    const r = await row('SELECT updated_at FROM auctions WHERE id = 2');
    assert.equal((await send('patch', '/auctions/2', { version: r.updated_at, changes: { listed: true } })).status, 200);
    assert.equal((await row('SELECT is_active FROM auctions WHERE id = 2')).is_active[0], 1);
    const r2 = await row('SELECT updated_at FROM auctions WHERE id = 2');
    assert.equal((await send('patch', '/auctions/2', { version: r2.updated_at, changes: { listed: false } })).status, 200);
    assert.equal((await row('SELECT is_active FROM auctions WHERE id = 2')).is_active[0], 0);
  });

  test('images: add, refuse duplicates, change a link (main image follows); changing the main image moves its row', async () => {
    assert.equal((await send('post', '/auctions/1/images', { url: '/uploads/gallery-2.webp' })).status, 201);
    assert.equal((await send('post', '/auctions/1/images', { url: '/uploads/gallery-2.webp' })).status, 409);
    assert.equal((await send('post', '/auctions/999/images', { url: '/uploads/x.jpg' })).status, 404);
    const moved = await send('patch', '/auctions/1/images', { from: '/uploads/test-a.jpg', to: '/uploads/test-a-v2.jpg' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await row('SELECT image_url FROM auctions WHERE id = 1')).image_url, '/uploads/test-a-v2.jpg');
    assert.deepEqual((await rows('SELECT image_url FROM auction_images WHERE auction_id = 1 ORDER BY image_url')).map((x) => x.image_url), ['/uploads/gallery-2.webp', '/uploads/test-a-v2.jpg']);
    assert.equal((await send('patch', '/auctions/1/images', { from: '/uploads/gone.jpg', to: '/uploads/z.jpg' })).status, 409);
    const v = (await row('SELECT updated_at FROM auctions WHERE id = 1')).updated_at;
    assert.equal((await send('patch', '/auctions/1', { version: v, changes: { imageUrl: '/uploads/test-a-v3.jpg' } })).status, 200);
    assert.equal((await rows("SELECT COUNT(*) AS n FROM auction_images WHERE auction_id = 1 AND image_url = '/uploads/test-a-v3.jpg'"))[0].n, 1);
  });

  test('notices: add and change', async () => {
    assert.equal((await send('post', '/auctions/2/notices', { url: '/uploads/sale-notice-2.pdf' })).status, 201);
    assert.equal((await send('patch', '/auctions/2/notices', { from: '/uploads/sale-notice-2.pdf', to: '/uploads/sale-notice-2b.pdf' })).status, 200);
    assert.deepEqual((await rows('SELECT notice_url FROM auction_notices WHERE auction_id = 2')).map((x) => x.notice_url), ['/uploads/sale-notice-2b.pdf']);
  });

  test('blogs: add sets created_at and read time; edit with the version; stale edit → 409', async () => {
    const res = await send('post', '/blogs', { title: 'TEST How bank auctions work', content: 'word '.repeat(420), isFeatured: true, category: 'Guides' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const b = await row('SELECT * FROM blogs WHERE id = ?', [res.body.data.id]);
    assert.equal(b.read_time, '2 min read');
    assert.equal(b.is_featured[0], 1);
    assert.ok(b.created_at.startsWith('20'));
    const edit = await send('patch', `/blogs/${b.id}`, { version: res.body.data.version, changes: { title: 'TEST How bank auctions work (2027)', isFeatured: false } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal((await row('SELECT title, is_featured FROM blogs WHERE id = ?', [b.id])).is_featured[0], 0);
    const stale = await send('patch', `/blogs/${b.id}`, { version: res.body.data.version, changes: { title: 'Lost update title' } });
    assert.equal(stale.status, 409);
  });

  test('a failure inside a save rolls the whole change back', async () => {
    const before = await row('SELECT * FROM auctions WHERE id = 1');
    const failing = { getConnection: async () => {
      const c = await writer.getConnection();
      const q = c.query.bind(c);
      c.query = (sql, p) => (/^UPDATE auction_images/.test(sql) ? Promise.reject(Object.assign(new Error('boom'), { code: 'ER_LOCK_DEADLOCK' })) : q(sql, p));
      return c;
    } };
    const s = createWriteService({ getPool: () => failing, readQuery: writer });
    await assert.rejects(s.updateAuction(ADMIN, '1', { version: before.updated_at, changes: { imageUrl: '/uploads/rollback.jpg', title: 'Should roll back' } }));
    const after = await row('SELECT * FROM auctions WHERE id = 1');
    assert.equal(after.title, before.title);
    assert.equal(after.image_url, before.image_url);
    assert.equal(after.updated_at, before.updated_at);
  });

  test('the DATABASE refuses the writer: DELETE, read-only columns, DDL, users and payments', async () => {
    const refused = async (sql, codes) => {
      await assert.rejects(writer.query(sql), (e) => codes.includes(e.code), sql);
    };
    const T = ['ER_TABLEACCESS_DENIED_ERROR'];
    await refused('DELETE FROM auctions WHERE id = 2', T);
    await refused('DELETE FROM auction_images WHERE auction_id = 1', T);
    await refused('DELETE FROM blogs', T);
    await refused("UPDATE auctions SET property_id = 'HACK00000000001' WHERE id = 1", ['ER_COLUMNACCESS_DENIED_ERROR']);
    await refused("UPDATE auctions SET created_at = '2000-01-01' WHERE id = 1", ['ER_COLUMNACCESS_DENIED_ERROR']);
    await refused("UPDATE auctions SET created_by_email = 'x@y.z' WHERE id = 1", ['ER_COLUMNACCESS_DENIED_ERROR']);
    await refused("UPDATE auction_images SET auction_id = 2 WHERE auction_id = 1", ['ER_COLUMNACCESS_DENIED_ERROR']);
    await refused('UPDATE blogs SET created_at = NOW() WHERE id = 1', ['ER_COLUMNACCESS_DENIED_ERROR']);
    await refused('SELECT email FROM users', T);
    await refused('SELECT * FROM payments', T);
    await refused("UPDATE users SET blocked = b'1'", T);
    await refused('SELECT * FROM user_saved_auctions', T);
    await refused('DROP TABLE blogs', T);
    await refused('ALTER TABLE auctions ADD COLUMN x INT', T);
    await refused('TRUNCATE TABLE auctions', T);
    await refused('CREATE TABLE auctionhub_x (id INT)', T);
    assert.equal((await rows('SELECT COUNT(*) AS n FROM auctions'))[0].n, 3); // 2 seeded + 1 added; nothing removed
  });
});
