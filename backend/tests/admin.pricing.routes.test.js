// Admin pricing plans API: who may view and change plans, the order of the checks, body validation, and that plans
// can't be deleted. Fake session and fake pricing service; no database connection is opened.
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

function makeApp({ writesApproved = false, pricingWritesApproved = true, writerProblems = [], panelApproved = true } = {}) {
  const calls = [];
  const pricingService = {
    list: async () => { calls.push(['list']); return { configured: true, plans: [{ id: 1, slug: 'monthly' }] }; },
    create: async (admin, body) => { calls.push(['create', admin.id, body]); return { id: 2, ...body, version: 1 }; },
    update: async (admin, id, body) => { calls.push(['update', admin.id, id, body]); return { id, version: body.version + 1, changed: Object.keys(body).filter((k) => k !== 'version') }; },
  };
  const a = express();
  a.use(express.json());
  a.use('/api/admin', createAdminRouter({
    adminAuthService, adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
    adminCfg: { isProd: false, panelApproved, userDirectoryApproved: false, writesApproved, pricingWritesApproved },
    adminService: {}, insightsService: { adminTableExists: async () => false }, checks: { registration: async () => [], passwordReset: async () => [] },
    devPreviewCfg: readDevPreviewConfig({}), devAdminService: {}, writeService: {}, pricingService,
    writerCheck: async () => writerProblems, mediaHosts: ['chennaibankauction.com'], log: () => {},
  }));
  a.use(errorHandler);
  return { app: a, calls };
}
const send = (app, method, path, body, { token = 'super-token', csrf = true } = {}) => {
  let r = request(app)[method](`/api/admin${path}`).set('Cookie', [`ah_admin=${token}`, ...(csrf ? [`ah_csrf=${CSRF}`] : [])]).set('Origin', ORIGIN);
  if (csrf) r = r.set('X-CSRF-Token', CSRF);
  return body === undefined ? r : r.send(body);
};
const PLAN = { slug: 'quarterly', name: 'Quarterly', priceInr: 1200, durationMonths: 3, features: ['All auction details', 'Email alerts'] };

describe('who may view and change pricing plans', () => {
  test('no session → 401; nothing reaches the service', async () => {
    const { app, calls } = makeApp();
    assert.equal((await request(app).get('/api/admin/pricing/plans')).status, 401);
    assert.equal((await request(app).post('/api/admin/pricing/plans').send(PLAN)).status, 401);
    assert.deepEqual(calls, []);
  });

  test('every admin role can view the full plan list', async () => {
    const { app } = makeApp();
    for (const token of ['viewer-token', 'admin-token', 'super-token']) {
      const r = await send(app, 'get', '/pricing/plans', undefined, { token, csrf: false });
      assert.equal(r.status, 200, token);
      assert.equal(r.body.data.plans[0].slug, 'monthly');
    }
  });

  test('VIEWER → 403 ADMIN_WRITE_FORBIDDEN; ADMIN → 403 PRICING_WRITE_FORBIDDEN; only SUPER_ADMIN saves', async () => {
    const { app, calls } = makeApp();
    assert.equal((await send(app, 'post', '/pricing/plans', PLAN, { token: 'viewer-token' })).body.code, 'ADMIN_WRITE_FORBIDDEN');
    for (const [m, p, b] of [['post', '/pricing/plans', PLAN], ['patch', '/pricing/plans/1', { version: 1, priceInr: 999 }]]) {
      const r = await send(app, m, p, b, { token: 'admin-token' });
      assert.equal(r.status, 403); assert.equal(r.body.code, 'PRICING_WRITE_FORBIDDEN');
    }
    assert.deepEqual(calls, []);
    const ok = await send(app, 'post', '/pricing/plans', PLAN);
    assert.equal(ok.status, 201);
    assert.deepEqual(calls[0], ['create', 8, { ...PLAN, originalPriceInr: null, description: null, badge: null, sortOrder: 0, enabled: false, visible: false }]);
  });

  test('CSRF is required; pricing writes switched off → 503 PRICING_WRITES_DISABLED; writer not ready → 503', async () => {
    let { app, calls } = makeApp();
    assert.equal((await send(app, 'post', '/pricing/plans', PLAN, { csrf: false })).body.code, 'CSRF_INVALID');
    assert.deepEqual(calls, []);
    ({ app, calls } = makeApp({ pricingWritesApproved: false }));
    for (const [m, p, b] of [['post', '/pricing/plans', PLAN], ['patch', '/pricing/plans/1', { version: 1, priceInr: 999 }]]) {
      const r = await send(app, m, p, b);
      assert.equal(r.status, 503); assert.equal(r.body.code, 'PRICING_WRITES_DISABLED');
      assert.match(r.body.message, /ADMIN_PRICING_WRITES_APPROVED/);
    }
    ({ app, calls } = makeApp({ writerProblems: ['the writer account could not be checked'] }));
    assert.equal((await send(app, 'patch', '/pricing/plans/1', { version: 1, enabled: true })).body.code, 'ADMIN_WRITER_UNAVAILABLE');
    assert.deepEqual(calls, []);
  });

  test('the two switches are independent: ADMIN_WRITES_APPROVED never opens pricing, ADMIN_PRICING_WRITES_APPROVED never opens auctions or blogs', async () => {
    let { app, calls } = makeApp({ writesApproved: true, pricingWritesApproved: false });
    assert.equal((await send(app, 'post', '/pricing/plans', PLAN)).body.code, 'PRICING_WRITES_DISABLED');
    assert.equal((await send(app, 'patch', '/pricing/plans/1', { version: 1, enabled: true })).body.code, 'PRICING_WRITES_DISABLED');
    assert.deepEqual(calls, []);
    ({ app, calls } = makeApp({ writesApproved: false, pricingWritesApproved: true }));
    for (const [m, p, b] of [['post', '/auctions', { title: 'x' }], ['patch', '/auctions/1', { title: 'x' }], ['post', '/blogs', { title: 'x' }], ['patch', '/blogs/1', { title: 'x' }], ['post', '/auctions/1/images', { url: 'x' }]]) {
      const r = await send(app, m, p, b);
      assert.equal(r.status, 503, `${m} ${p}`); assert.equal(r.body.code, 'ADMIN_WRITES_DISABLED', `${m} ${p}`);
    }
    assert.ok(!(await send(app, 'post', '/pricingx', PLAN)).body.code?.startsWith('PRICING'), 'a lookalike path is not pricing');
    const perms = (await send(app, 'get', '/session', undefined, { csrf: false })).body.data;
    assert.ok(perms.permissions.includes('pricing:write'));
    assert.ok(!perms.permissions.some((p) => ['auctions:write', 'media:write', 'blogs:write'].includes(p)));
    assert.equal(perms.features.writes, false); assert.equal(perms.features.pricingWrites, true); assert.equal(perms.features.delete, false);
  });

  test('admin panel switched off → 503 for reads and writes', async () => {
    const { app } = makeApp({ panelApproved: false });
    assert.equal((await send(app, 'get', '/pricing/plans', undefined, { csrf: false })).body.code, 'ADMIN_UNAVAILABLE');
  });

  test('plans can never be deleted', async () => {
    const { app, calls } = makeApp();
    const r = await send(app, 'delete', '/pricing/plans/1');
    assert.equal(r.status, 405);
    assert.deepEqual(calls, []);
  });

  test('/session grants pricing:write only to SUPER_ADMIN while writes are ready', async () => {
    let { app } = makeApp();
    const perms = async (token) => (await send(app, 'get', '/session', undefined, { token, csrf: false })).body.data.permissions;
    assert.ok((await perms('super-token')).includes('pricing:write'));
    assert.ok(!(await perms('admin-token')).includes('pricing:write'));
    assert.ok(!(await perms('viewer-token')).includes('pricing:write'));
    ({ app } = makeApp({ pricingWritesApproved: false, writesApproved: true }));
    assert.ok(!(await perms('super-token')).includes('pricing:write'));
    ({ app } = makeApp({ writerProblems: ['not ready'] }));
    assert.ok(!(await perms('super-token')).includes('pricing:write'));
  });
});

describe('validation', () => {
  const bad = async (method, path, body) => {
    const { app, calls } = makeApp();
    const r = await send(app, method, path, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(calls, []);
    return r.body;
  };

  test('create: amount, duration, code, features and unknown fields', async () => {
    for (const body of [
      { ...PLAN, priceInr: 0 }, { ...PLAN, priceInr: -5 }, { ...PLAN, priceInr: 99.5 }, { ...PLAN, priceInr: 10_000_001 }, { ...PLAN, priceInr: 'abc' },
      { ...PLAN, durationMonths: 0 }, { ...PLAN, durationMonths: 61 }, { ...PLAN, durationMonths: 1.5 },
      { ...PLAN, slug: 'Bad Slug' }, { ...PLAN, slug: 'a' }, { ...PLAN, slug: '-x' }, { ...PLAN, slug: undefined },
      { ...PLAN, name: '' }, { ...PLAN, name: 'x'.repeat(61) }, { ...PLAN, name: 'two\nlines' },
      { ...PLAN, features: ['a', 'A'] }, { ...PLAN, features: Array.from({ length: 13 }, (_, i) => `f${i}`) }, { ...PLAN, features: [''] }, { ...PLAN, features: 'text' },
      { ...PLAN, description: 'x'.repeat(301) }, { ...PLAN, badge: 'x'.repeat(31) }, { ...PLAN, enabled: 'yes' },
      { ...PLAN, id: 5 }, { ...PLAN, version: 3 }, { ...PLAN, createdBy: 1 }, { ...PLAN, discount: '50%' },
    ]) await bad('post', '/pricing/plans', body);
  });

  test('edit: needs a version and at least one change; slug can never be changed', async () => {
    await bad('patch', '/pricing/plans/1', { priceInr: 500 });
    await bad('patch', '/pricing/plans/1', { version: 1 });
    await bad('patch', '/pricing/plans/1', { version: 1, slug: 'renamed' });
    await bad('patch', '/pricing/plans/1', { version: 1, priceInr: 0 });
    await bad('patch', '/pricing/plans/abc', { version: 1, priceInr: 500 });
  });

  test('edit: enable and disable, show and hide, reach the service as booleans', async () => {
    const { app, calls } = makeApp();
    const r = await send(app, 'patch', '/pricing/plans/4', { version: 2, enabled: false, visible: true });
    assert.equal(r.status, 200);
    assert.deepEqual(calls[0], ['update', 8, 4, { version: 2, enabled: false, visible: true }]);
  });

  test('blank description and badge are stored as empty (null)', async () => {
    const { app, calls } = makeApp();
    await send(app, 'post', '/pricing/plans', { ...PLAN, description: '  ', badge: '' });
    assert.equal(calls[0][2].description, null);
    assert.equal(calls[0][2].badge, null);
  });
});
