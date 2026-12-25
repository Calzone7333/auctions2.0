// Development-only admin preview (src/admin/devPreview.js): when it may exist, who it answers, and that the
// production admin chain is unchanged beside it. Fake services only; no database connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { createAdminService } from '../src/admin/admin.service.js';
import { readDevPreviewConfig, devPreviewRefusal } from '../src/admin/devPreview.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ON = readDevPreviewConfig({ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'development' });
const checks = { registration: async () => ['x'], passwordReset: async () => ['x'] };
const adminCfg = { isProd: false, panelApproved: false, userDirectoryApproved: false };

/** The real service (so the directory rule is the real one) with the dashboard stubbed. */
const devAdminService = () => ({
  ...createAdminService({ cfg: { ...adminCfg, userDirectoryApproved: false }, auctions: {}, users: { stats: async () => { throw new Error('no db'); } } }),
  dashboard: async () => ({ totals: { auctions: 3 } }),
});
const insightsService = {
  platform: async () => ({ payments: { available: true, total: 2 } }),
  subscriptions: async () => ({ premium: { accounts: 1 } }),
  paymentSummary: async () => ({ total: 2 }),
  payments: async (f) => ({ items: [{ id: 1, orderRef: '…abcd' }], meta: { page: f.page, total: 1 } }),
  mediaSummary: async () => ({ auctions: 3 }),
  media: async (f) => ({ items: [], meta: { page: f.page, total: 0 } }),
  saved: async () => ({ total: 0 }),
  blogs: async (f) => ({ items: [], meta: { page: f.page, total: 0 } }),
  adminTableExists: async () => false,
};

function app({ devPreviewCfg = ON, devPreview, adminService, panelApproved = false } = {}) {
  const lines = [];
  const a = express();
  a.use('/api/admin', createAdminRouter({
    devPreviewCfg, devPreview, checks, insightsService, devAdminService: devAdminService(),
    adminCfg: { ...adminCfg, panelApproved },
    adminService: adminService ?? { dashboard: async () => { throw new Error('the signed-in service must not be reached'); } },
    adminAuthService: { authenticate: async () => { throw Object.assign(new Error('bad'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' }); } },
    log: (l) => lines.push(l),
  }));
  a.use(errorHandler);
  a.lines = lines;
  return a;
}

describe('readDevPreviewConfig: only an explicit development run may enable it', () => {
  const cases = [
    [{}, false, 0],
    [{ NODE_ENV: 'development' }, false, 0],
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'development' }, true, 0],
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'production' }, false, 1],
    [{ ADMIN_DEV_PREVIEW: 'true' }, false, 1], // NODE_ENV unset is NOT development
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'test' }, false, 1],
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'Development ' }, false, 1],
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'development', TRUST_PROXY: 'true' }, false, 1],
    [{ ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'production', TRUST_PROXY: '1' }, false, 2],
  ];
  for (const [e, enabled, reasons] of cases) {
    test(`${JSON.stringify(e)} → ${enabled ? 'on' : 'off'}`, () => {
      const c = readDevPreviewConfig(e);
      assert.equal(c.enabled, enabled);
      assert.equal(c.refused.length, reasons);
    });
  }
});

describe('devPreviewRefusal', () => {
  const req = (headers = {}, addr = '127.0.0.1') => ({ headers: { host: 'localhost:5000', ...headers }, socket: { remoteAddress: addr } });
  test('loopback with a localhost Host is allowed (IPv4, IPv6, mapped)', () => {
    for (const addr of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(devPreviewRefusal(req({}, addr)), null);
    assert.equal(devPreviewRefusal(req({ host: '127.0.0.1:5000', origin: 'http://localhost:5173' })), null);
  });
  test('anything else is refused', () => {
    assert.match(devPreviewRefusal(req({}, '192.168.1.20')), /loopback/);
    assert.match(devPreviewRefusal(req({}, null)), /loopback/);
    assert.match(devPreviewRefusal(req({ host: 'auctionhub.example' })), /Host/);
    assert.match(devPreviewRefusal(req({ host: 'localhost.evil.test' })), /Host/);
    assert.match(devPreviewRefusal(req({ host: undefined })), /Host/);
    for (const h of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'via']) {
      assert.match(devPreviewRefusal(req({ [h]: '1.2.3.4' })), /proxy/, h);
    }
    assert.match(devPreviewRefusal(req({ origin: 'https://evil.example' })), /Origin/);
    assert.match(devPreviewRefusal(req({ origin: 'http://localhost.evil.example' })), /Origin/);
  });
});

describe('/api/admin/dev/* when the preview is on', () => {
  const a = app();
  test('session is a read-only preview viewer, not an account', async () => {
    const res = await request(a).get('/api/admin/dev/session').expect(200);
    assert.deepEqual(res.body.data.admin, { id: null, email: null, fullName: 'Development preview', role: 'VIEWER' });
    assert.deepEqual(res.body.data.permissions, ['admin:read']);
    assert.equal(res.body.data.features.devPreview, true);
    assert.equal(res.body.data.features.writes, false);
    assert.equal(res.body.data.features.userDirectory, false);
    assert.equal(res.headers['cache-control'], 'private, no-store');
  });
  test('serves the read routes without sign-in', async () => {
    assert.equal((await request(a).get('/api/admin/dev/dashboard').expect(200)).body.data.totals.auctions, 3);
    assert.equal((await request(a).get('/api/admin/dev/payments').expect(200)).body.data[0].orderRef, '…abcd');
    for (const p of ['platform', 'subscriptions', 'payments/summary', 'media', 'media/summary', 'saved', 'blogs']) {
      await request(a).get(`/api/admin/dev/${p}`).expect(200);
    }
    const s = await request(a).get('/api/admin/dev/settings').expect(200);
    assert.equal(s.body.data.devPreview.writes, false);
    assert.equal(s.body.data.devPreview.localOnly, true);
    assert.equal(s.body.data.adminAccounts.tableExists, false);
    assert.equal(s.body.data.adminPanel.enabled, false);
  });
  test('the user directory stays off (names, emails, phones)', async () => {
    assert.equal((await request(a).get('/api/admin/dev/users').expect(503)).body.code, 'ADMIN_USERS_UNAVAILABLE');
    assert.equal((await request(a).get('/api/admin/dev/users/1').expect(503)).body.code, 'ADMIN_USERS_UNAVAILABLE');
  });
  test('writes are refused for every method', async () => {
    for (const m of ['post', 'put', 'patch', 'delete']) {
      assert.equal((await request(a)[m]('/api/admin/dev/auctions/1').expect(405)).body.code, 'METHOD_NOT_ALLOWED');
    }
  });
  test('validation still applies', async () => {
    await request(a).get('/api/admin/dev/payments?limit=1000').expect(400);
    await request(a).get('/api/admin/dev/payments?customer_email=x').expect(400);
    await request(a).get('/api/admin/dev/media?has=everything').expect(400);
  });
  test('requests through a proxy, from another host name or another origin are refused', async () => {
    for (const [h, v] of [['X-Forwarded-For', '203.0.113.9'], ['Forwarded', 'for=203.0.113.9'], ['X-Real-IP', '203.0.113.9'], ['Host', 'auctionhub.example'], ['Origin', 'https://evil.example']]) {
      const res = await request(a).get('/api/admin/dev/dashboard').set(h, v).expect(403);
      assert.equal(res.body.code, 'ADMIN_DEV_PREVIEW_REFUSED', h);
    }
  });
  test('a non-loopback client is refused', async () => {
    const remote = app({ devPreview: { remoteAddress: () => '198.51.100.4' } });
    assert.equal((await request(remote).get('/api/admin/dev/session').expect(403)).body.code, 'ADMIN_DEV_PREVIEW_REFUSED');
  });
  test('requests are logged without query strings', async () => {
    await request(a).get('/api/admin/dev/payments?status=secretsearch');
    assert.ok(a.lines.some((l) => l === '[admin] dev-preview GET /api/admin/dev/payments → 200'), a.lines.join('\n'));
    assert.ok(!a.lines.join('\n').includes('secretsearch'));
  });
  test('the production admin routes beside it still need a real admin session', async () => {
    for (const p of ['/session', '/dashboard', '/payments', '/settings', '/users/stats']) {
      assert.equal((await request(a).get(`/api/admin${p}`).expect(401)).body.code, 'ADMIN_SESSION_REQUIRED', p);
    }
    // A forged / expired cookie is not upgraded by the preview.
    assert.equal((await request(a).get('/api/admin/dashboard').set('Cookie', 'ah_admin=forged.token.value').expect(401)).body.code, 'ADMIN_SESSION_EXPIRED');
  });
});

describe('/api/admin/dev/* when the preview is off', () => {
  for (const [name, e] of [
    ['production', { ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'production' }],
    ['not requested', { NODE_ENV: 'development' }],
    ['behind a proxy', { ADMIN_DEV_PREVIEW: 'true', NODE_ENV: 'development', TRUST_PROXY: 'true' }],
  ]) {
    test(`${name}: not mounted, so the normal admin sign-in answers (401)`, async () => {
      const a = app({ devPreviewCfg: readDevPreviewConfig(e) });
      for (const p of ['/dev/session', '/dev/dashboard', '/dev/payments']) {
        assert.equal((await request(a).get(`/api/admin${p}`).expect(401)).body.code, 'ADMIN_SESSION_REQUIRED', p);
      }
    });
  }
});
