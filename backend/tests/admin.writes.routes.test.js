// Admin Add/Edit API (docs/admin-add-edit-plan.md): who may write, in what order the checks run, what a body may
// contain, and that Delete does not exist. Fake session and fake write service; no database connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { readDevPreviewConfig } from '../src/admin/devPreview.js';
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(43);
const ADMINS = {
  'admin-token': { id: 7, email: 'ops@example.invalid', fullName: 'Ops', role: 'ADMIN' },
  'super-token': { id: 8, email: 'owner@example.invalid', fullName: 'Owner', role: 'SUPER_ADMIN' },
  'viewer-token': { id: 9, email: 'viewer@example.invalid', fullName: 'Viewer', role: 'VIEWER' },
};
const adminAuthService = {
  authenticate: async (token) => {
    if (!ADMINS[token]) throw Object.assign(new Error('bad'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' });
    return { admin: ADMINS[token], mustChangePassword: false, session: {} };
  },
};
const OFF = readDevPreviewConfig({});
const checks = { registration: async () => [], passwordReset: async () => [] };

function makeApp({ writesApproved = true, writerProblems = [], devPreviewCfg = OFF } = {}) {
  const calls = [];
  const rec = (name) => async (...args) => { calls.push([name, ...args]); return { id: 1, name }; };
  const writeService = {
    createAuction: rec('createAuction'), updateAuction: rec('updateAuction'), addMedia: rec('addMedia'), updateMedia: rec('updateMedia'),
    createBlog: rec('createBlog'), updateBlog: rec('updateBlog'), auctionRecord: rec('auctionRecord'), blogRecord: rec('blogRecord'),
  };
  const a = express();
  a.use(express.json());
  a.use('/api/admin', createAdminRouter({
    adminAuthService, adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
    adminCfg: { isProd: false, panelApproved: true, userDirectoryApproved: false, writesApproved },
    adminService: {}, insightsService: { adminTableExists: async () => false }, checks, devPreviewCfg,
    devAdminService: {}, writeService, writerCheck: async () => writerProblems, mediaHosts: ['chennaibankauction.com'],
    log: () => {},
  }));
  a.use(errorHandler);
  return { app: a, calls };
}

const send = (app, method, path, body, { token = 'admin-token', csrf = true, origin = ORIGIN } = {}) => {
  let r = request(app)[method](`/api/admin${path}`).set('Cookie', [`ah_admin=${token}`, ...(csrf ? [`ah_csrf=${CSRF}`] : [])]);
  if (csrf) r = r.set('X-CSRF-Token', CSRF);
  if (origin) r = r.set('Origin', origin);
  return body === undefined ? r : r.send(body);
};

const AUCTION = { title: 'Flat in Anna Nagar', bankName: 'Canara Bank', city: 'Chennai', propertyType: 'Residential Flat', reservePrice: '2500000', auctionDate: '2027-03-01T11:00' };
const VERSION = '2026-12-01 10:00:00.000000';

describe('who may write, and in what order the checks run', () => {
  test('no session → 401 before anything else', async () => {
    const { app, calls } = makeApp();
    const res = await request(app).post('/api/admin/auctions').send(AUCTION);
    assert.equal(res.status, 401);
    assert.deepEqual(calls, []);
  });

  test('VIEWER → 403 ADMIN_WRITE_FORBIDDEN, even with CSRF and writes approved', async () => {
    const { app, calls } = makeApp();
    const res = await send(app, 'post', '/auctions', AUCTION, { token: 'viewer-token' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ADMIN_WRITE_FORBIDDEN');
    assert.deepEqual(calls, []);
  });

  test('missing or mismatched CSRF → 403 CSRF_INVALID; foreign Origin → 403 ORIGIN_NOT_ALLOWED', async () => {
    const { app, calls } = makeApp();
    assert.equal((await send(app, 'post', '/auctions', AUCTION, { csrf: false })).body.code, 'CSRF_INVALID');
    const mismatched = await request(app).post('/api/admin/auctions').set('Cookie', ['ah_admin=admin-token', `ah_csrf=${CSRF}`]).set('X-CSRF-Token', 'd'.repeat(43)).send(AUCTION);
    assert.equal(mismatched.body.code, 'CSRF_INVALID');
    assert.equal((await send(app, 'post', '/auctions', AUCTION, { origin: 'https://evil.example' })).body.code, 'ORIGIN_NOT_ALLOWED');
    assert.deepEqual(calls, []);
  });

  test('ADMIN_WRITES_APPROVED off → 503 ADMIN_WRITES_DISABLED for every Add/Edit; nothing is called', async () => {
    const { app, calls } = makeApp({ writesApproved: false });
    for (const [m, p, b] of [['post', '/auctions', AUCTION], ['patch', '/auctions/1', { version: VERSION, changes: { title: 'New title here' } }],
      ['post', '/auctions/1/images', { url: '/uploads/a.jpg' }], ['patch', '/auctions/1/notices', { from: '/uploads/a.pdf', to: '/uploads/b.pdf' }],
      ['post', '/blogs', { title: 'A post title', content: 'Body' }], ['patch', '/blogs/1', { version: 'a'.repeat(64), changes: { title: 'Another title' } }]]) {
      const res = await send(app, m, p, b);
      assert.equal(res.status, 503, `${m} ${p}`);
      assert.equal(res.body.code, 'ADMIN_WRITES_DISABLED');
    }
    assert.deepEqual(calls, []);
  });

  test('writer account unsafe or missing → 503 ADMIN_WRITER_UNAVAILABLE (never falls back to the read account)', async () => {
    const { app, calls } = makeApp({ writerProblems: ['has DELETE on auctions'] });
    const res = await send(app, 'post', '/auctions', AUCTION);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ADMIN_WRITER_UNAVAILABLE');
    assert.doesNotMatch(JSON.stringify(res.body), /DELETE|hado|password/i);
    assert.deepEqual(calls, []);
  });

  test('ADMIN and SUPER_ADMIN may add; the creator comes from the session, never the body', async () => {
    const { app, calls } = makeApp();
    for (const token of ['admin-token', 'super-token']) {
      const res = await send(app, 'post', '/auctions', AUCTION, { token });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
    assert.equal(calls[0][0], 'createAuction');
    assert.equal(calls[0][1].email, 'ops@example.invalid');
    assert.equal(calls[1][1].role, 'SUPER_ADMIN');
    assert.deepEqual(calls[0][2], { ...AUCTION, reservePrice: '2500000.00', auctionDate: '2027-03-01 11:00:00', listed: false });
  });
});

describe('Delete does not exist', () => {
  test('DELETE and PUT → 405 on every admin path, for SUPER_ADMIN with CSRF and writes approved', async () => {
    const { app, calls } = makeApp();
    for (const p of ['/auctions/1', '/auctions/1/images', '/auctions/1/notices', '/blogs/1', '/users/2', '/payments/1']) {
      for (const m of ['delete', 'put']) {
        const res = await send(app, m, p, {}, { token: 'super-token' });
        assert.equal(res.status, 405, `${m} ${p}`);
        assert.equal(res.body.code, 'METHOD_NOT_ALLOWED');
      }
    }
    assert.deepEqual(calls, []);
  });

  test('POST/PATCH to anything outside Add/Edit (users, payments, subscriptions) → 404 after the checks', async () => {
    const { app, calls } = makeApp();
    for (const [m, p] of [['patch', '/users/2'], ['post', '/users/2/block'], ['patch', '/payments/1'], ['post', '/subscriptions'], ['post', '/auctions/1/delete']]) {
      const res = await send(app, m, p, { status: 'paid' });
      assert.ok([400, 404].includes(res.status), `${m} ${p} → ${res.status}`);
    }
    assert.deepEqual(calls, []);
  });
});

describe('bodies: read-only columns can never be sent, values are checked', () => {
  test('server-set and read-only fields are rejected on Add and Edit', async () => {
    const { app, calls } = makeApp();
    for (const extra of [{ id: 5 }, { propertyId: 'HACK00000000001' }, { createdAt: '2020-01-01 00:00:00' }, { createdByEmail: 'x@y.z' }, { updatedAt: '2020-01-01 00:00:00' }, { role: 'SUPER_ADMIN' }]) {
      assert.equal((await send(app, 'post', '/auctions', { ...AUCTION, ...extra })).status, 400, JSON.stringify(extra));
      assert.equal((await send(app, 'patch', '/auctions/1', { version: VERSION, changes: { title: 'Valid new title', ...extra } })).status, 400, JSON.stringify(extra));
    }
    assert.equal((await send(app, 'post', '/blogs', { title: 'A post title', content: 'Body', readTime: '1 min read' })).status, 400);
    assert.equal((await send(app, 'post', '/blogs', { title: 'A post title', content: 'Body', createdAt: '2020-01-01' })).status, 400);
    assert.deepEqual(calls, []);
  });

  test('required fields, amounts, dates, links and text are validated with field-level messages', async () => {
    const { app } = makeApp();
    const bad = [
      [{ title: undefined }, 'title'], [{ title: 'abc' }, 'title'], [{ reservePrice: '-5' }, 'reservePrice'], [{ reservePrice: '12.345' }, 'reservePrice'],
      [{ reservePrice: '1e9' }, 'reservePrice'], [{ auctionDate: '2027-02-30T10:00' }, 'auctionDate'], [{ auctionDate: 'tomorrow' }, 'auctionDate'],
      [{ imageUrl: 'javascript:alert(1)' }, 'imageUrl'], [{ imageUrl: 'https://evil.example/a.jpg' }, 'imageUrl'], [{ imageUrl: 'http://chennaibankauction.com/a.jpg' }, 'imageUrl'],
      [{ imageUrl: '/uploads/../../etc/passwd' }, 'imageUrl'], [{ imageUrl: '/uploads/a.exe' }, 'imageUrl'], [{ noticeUrl: '/uploads/a.mp4' }, 'noticeUrl'],
      [{ city: 'Chen\u0000nai' }, 'city'], [{ title: 'Two\nlines title' }, 'title'], [{ contactNumber: 'call me' }, 'contactNumber'], [{ listed: 'yes' }, 'listed'],
    ];
    for (const [patch, field] of bad) {
      const res = await send(app, 'post', '/auctions', { ...AUCTION, ...patch });
      assert.equal(res.status, 400, JSON.stringify(patch));
      assert.ok(res.body.details?.some((d) => d.field === field), `${JSON.stringify(patch)} → ${JSON.stringify(res.body.details)}`);
    }
  });

  test('accepts the link shapes that exist in the database', async () => {
    const { app, calls } = makeApp();
    for (const imageUrl of ['/uploads/9b2f_photo-1.JPG', 'https://chennaibankauction.com/uploads/x.webp', '']) {
      assert.equal((await send(app, 'post', '/auctions', { ...AUCTION, imageUrl, noticeUrl: '/uploads/sale_notice(1).pdf' })).status, 201, imageUrl);
    }
    assert.equal(calls.at(-1)[2].imageUrl, null); // blank → NULL, not ''
  });

  test('Edit needs the version and at least one change; media kinds are images or notices only', async () => {
    const { app, calls } = makeApp();
    assert.equal((await send(app, 'patch', '/auctions/1', { changes: { title: 'Valid new title' } })).status, 400);
    assert.equal((await send(app, 'patch', '/auctions/1', { version: VERSION, changes: {} })).status, 400);
    assert.equal((await send(app, 'patch', '/auctions/abc', { version: VERSION, changes: { title: 'Valid new title' } })).status, 400);
    assert.equal((await send(app, 'post', '/auctions/1/videos', { url: '/uploads/a.jpg' })).status, 400);
    assert.equal((await send(app, 'patch', '/auctions/1/images', { from: '/uploads/a.jpg', to: '/uploads/a.jpg' })).status, 400);
    assert.equal((await send(app, 'post', '/auctions/1/notices', { url: '/uploads/n.pdf' })).status, 201);
    assert.deepEqual(calls.at(-1).slice(2), ['1', 'notices', '/uploads/n.pdf']);
    const ok = await send(app, 'patch', '/auctions/1', { version: VERSION, changes: { listed: true, emdAmount: '' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(calls.at(-1)[3], { version: VERSION, changes: { listed: true, emdAmount: null } });
  });

  test('query strings are refused on writes', async () => {
    const { app, calls } = makeApp();
    assert.equal((await send(app, 'post', '/auctions?role=ADMIN', AUCTION)).status, 400);
    assert.deepEqual(calls, []);
  });
});

describe('session and settings tell the UI whether saving is possible', () => {
  const session = async (opts, token) => (await request(makeApp(opts).app).get('/api/admin/session').set('Cookie', [`ah_admin=${token}`])).body.data;

  test('writes only when approved, the role allows it and the writer is ready; delete is always false', async () => {
    const on = await session({}, 'admin-token');
    assert.equal(on.features.writes, true);
    assert.equal(on.features.delete, false);
    assert.ok(on.permissions.includes('auctions:write'));
    assert.equal((await session({}, 'viewer-token')).features.writes, false);
    assert.equal((await session({ writesApproved: false }, 'admin-token')).features.writes, false);
    const unready = await session({ writerProblems: ['x'] }, 'admin-token');
    assert.equal(unready.features.writes, false);
    assert.equal(unready.features.writerReady, false);
    assert.ok(!unready.permissions.includes('auctions:write'));
  });

  test('the development preview never writes, even with writes approved', async () => {
    const { app, calls } = makeApp({ devPreviewCfg: readDevPreviewConfig({ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'development' }) });
    for (const [m, p] of [['post', '/dev/auctions'], ['patch', '/dev/auctions/1'], ['post', '/dev/blogs'], ['delete', '/dev/auctions/1']]) {
      const res = await request(app)[m](`/api/admin${p}`).set('Host', 'localhost:5000').send(AUCTION);
      assert.equal(res.status, 405, `${m} ${p}`);
    }
    assert.deepEqual(calls, []);
  });
});
