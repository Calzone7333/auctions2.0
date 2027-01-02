// Admin API security, with the panel guarded by the independent admin sign-in (auctionhub_admins, docs/admin-auth.md):
// authentication, roles, manipulation attempts, public-site tokens, expiry/revocation, forced password change,
// approval gates, read-only enforcement, data safety and rate limits.
// Sign-in is email + password (no second factor, owner decision 25 Dec 2026).
// In-memory admin table + controllable clock, real JWT and bcrypt. No database connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { SignJWT } from 'jose';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { createAdminService } from '../src/admin/admin.service.js';
import { readAdminConfig } from '../src/admin/admin.config.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { createTokenService } from '../src/auth/token.service.js';
import { hashPassword } from '../src/auth/password.service.js';
import { readAdminAuthConfig, ADMIN_COOKIE } from '../src/adminAuth/adminAuth.config.js';
import { createAdminAuthRouter, createDefaultAdminAuthService } from '../src/adminAuth/adminAuth.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const ADMIN_JWT_SECRET = 'a'.repeat(48);
const PUBLIC_JWT_SECRET = 'u'.repeat(48);
const ENV = {
  NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: 'auctionhub_admin_app', ADMIN_DB_PASSWORD: 'x',
  DB_USER: 'auctionhub_ro', AUTH_DB_USER: 'auctionhub_app', ADMIN_JWT_SECRET, JWT_ACCESS_SECRET: PUBLIC_JWT_SECRET,
  ADMIN_BCRYPT_COST: '12', ADMIN_LOGIN_RATE_PER_EMAIL: '100',
};
const adminAuthCfg = readAdminAuthConfig(ENV);
const authCfg = readAuthConfig({ NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, BCRYPT_COST: '10', JWT_ACCESS_SECRET: PUBLIC_JWT_SECRET });
const PASSWORD = 'Harbour-Lights-2027';
const HASH = await hashPassword(PASSWORD, 12);
const T0 = Date.UTC(2026, 11, 25, 6, 0, 0);

/** In-memory auctionhub_admins (test-only rows; nothing here exists in any database). */
function memoryAdmins(clock) {
  const row = (id, email, role, over = {}) => ({
    id, email, fullName: `Fixture ${id}`, passwordHash: HASH, role, status: 'ACTIVE', mustChangePassword: false, failedLoginCount: 0, lockedUntil: 0,
    sessionVersion: 0, ...over,
  });
  const rows = [
    row(1, 'ops.lead@example.com', 'SUPER_ADMIN'),
    row(2, 'viewer@example.com', 'VIEWER'),
    row(3, 'temp@example.com', 'ADMIN', { mustChangePassword: true }),
  ];
  const view = (r) => r && ({ ...r, locked: r.lockedUntil > clock.now });
  const find = (id) => rows.find((x) => x.id === id);
  return {
    rows,
    findByEmail: async (e) => view(rows.find((r) => r.email === e)),
    findById: async (id) => view(find(id)),
    recordFailure: async (id, { maxFailures, minutes }) => {
      const r = find(id);
      r.failedLoginCount += 1;
      if (r.failedLoginCount >= maxFailures) { r.lockedUntil = clock.now + minutes * 60_000; r.sessionVersion += 1; }
    },
    recordSuccess: async (id) => { Object.assign(find(id), { failedLoginCount: 0, lockedUntil: 0 }); },
    bumpSessionVersion: async (id) => { find(id).sessionVersion += 1; },
    changePassword: async (id, hash) => { const r = find(id); Object.assign(r, { passwordHash: hash, mustChangePassword: false, sessionVersion: r.sessionVersion + 1 }); },
  };
}

/** Panel service over fake repositories, recording every call so tests can prove nothing ran. */
function fakeAdminService(adminCfg, calls) {
  const auctions = {
    overview: async () => { calls.push('overview'); return { total: 3, inactive: 0, upcoming: 1, live: 0, completed: 1, tbc: 1, unassignedBank: 0 }; },
    groupReport: async () => { calls.push('groupReport'); return []; },
    categoryTypes: async () => [],
    recentActivity: async () => [],
    list: async () => { calls.push('list'); return { rows: [], total: 0 }; },
    findById: async () => null,
  };
  const users = {
    // Deliberately returns columns that must never leave the server, to prove the whitelist drops them.
    list: async () => { calls.push('users.list'); return { rows: [{ id: 2, fullName: 'Test User', email: 'user@example.test', role: 'USER', accountType: 'FREE', blocked: 0, locked: 0, emailVerified: 1, createdAt: '2026-01-01', passwordHash: HASH, password_hash: HASH, reset_password_token: 'secret-reset', email_verification_token: 'secret-verify' }], total: 1 }; },
    findById: async (id) => (id === 2 ? { id: 2, fullName: 'Test User', email: 'user@example.test', role: 'USER', accountType: 'FREE', blocked: 0, locked: 0, emailVerified: 1, passwordHash: HASH, savedAuctions: 1, activeSessions: 0 } : null),
    stats: async () => ({ total: 3, admins: 2, premium: 0, blocked: 1, newLast30Days: 1, months: [] }),
  };
  return createAdminService({ cfg: adminCfg, auctions, users, cache: (_k, _t, fn) => fn(), now: () => '2026-12-25 12:00:00' });
}

function makeApp({ approved = true, directory = true, missing = [], limits, adminAuthService } = {}) {
  const clock = { now: T0 };
  const repo = memoryAdmins(clock);
  const adminCfg = readAdminConfig({ ADMIN_PANEL_APPROVED: String(approved), ADMIN_USER_DIRECTORY_APPROVED: String(directory) });
  const authOverrides = { cfg: adminAuthCfg, adminRepo: repo, checkAdminPrerequisites: async () => missing, now: () => clock.now };
  const adminAuth = adminAuthService ?? createDefaultAdminAuthService(adminAuthCfg, authOverrides);
  const calls = []; const logs = [];
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/admin/auth', createAdminAuthRouter({ ...authOverrides, adminAuthService: adminAuth }));
  app.use('/api/admin', createAdminRouter({
    authCfg, adminCfg, adminAuthCfg, adminAuthService: adminAuth, adminService: fakeAdminService(adminCfg, calls),
    checks: { registration: async () => [], passwordReset: async () => [{ code: 'EMAIL_NOT_CONFIGURED' }] },
    log: (l) => logs.push(l), limits,
  }));
  app.use(errorHandler);
  return { app, repo, clock, calls, logs };
}

async function csrf(app) {
  const r = await request(app).get('/api/admin/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
async function post(app, path, body, cookies = []) {
  const c = await csrf(app);
  return request(app).post(path).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', [c.cookie, ...cookies].join('; ')).send(body);
}
const cookieFrom = (res) => (res.headers['set-cookie'] ?? []).find((s) => s.startsWith(`${ADMIN_COOKIE}=`))?.split(';')[0];
/** Real sign-in through /api/admin/auth/login (email + password) → the ah_admin cookie pair. */
async function signIn(ctx, email = 'ops.lead@example.com') {
  ctx.clock.now += 1_000;
  const res = await post(ctx.app, '/api/admin/auth/login', { email, password: PASSWORD });
  assert.equal(res.status, 200, `sign-in ${email}: ${JSON.stringify(res.body)}`);
  return cookieFrom(res);
}
const get = (app, path, cookie) => request(app).get(path).set('Cookie', cookie ? [cookie] : []);

const ENDPOINTS = ['/session', '/dashboard', '/auctions', '/auctions/1', '/banks', '/categories', '/reports', '/users', '/users/stats', '/users/2', '/notifications', '/settings'];

describe('authentication (auctionhub_admins session cookie only)', () => {
  test('no session → 401 ADMIN_SESSION_REQUIRED on every admin endpoint, and no data is loaded', async () => {
    const { app, calls } = makeApp();
    for (const p of ENDPOINTS) {
      const res = await get(app, `/api/admin${p}`);
      assert.equal(res.status, 401, p);
      assert.equal(res.body.code, 'ADMIN_SESSION_REQUIRED', p);
    }
    assert.deepEqual(calls, []);
  });

  test('sign-in → panel works; the response names the admin from auctionhub_admins, with safe fields only', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    const res = await get(ctx.app, '/api/admin/session', cookie);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.admin, { id: 1, email: 'ops.lead@example.com', fullName: 'Fixture 1', role: 'SUPER_ADMIN' });
    assert.deepEqual(res.body.data.permissions, ['admin:read', 'users:read', 'admins:read']);
    assert.equal(res.body.data.features.writes, false);
    const raw = JSON.stringify(res.body);
    for (const bad of ['passwordHash', '$2a$', 'sessionVersion', 'failedLogin', 'lockedUntil']) assert.ok(!raw.includes(bad), `leaks ${bad}`);
    assert.match(res.headers['cache-control'], /no-store/);
  });

  test("the public site's tokens never open the panel: a valid users-table ADMIN access token is refused as Bearer and as cookie", async () => {
    const { app, calls } = makeApp();
    const publicToken = await createTokenService(authCfg).signAccess({ id: 1, email: 'admin@example.test', role: 'ADMIN', passwordHash: HASH });
    assert.equal((await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${publicToken}`)).status, 401);
    assert.equal((await get(app, '/api/admin/dashboard', `${ADMIN_COOKIE}=${publicToken}`)).status, 401);
    assert.deepEqual(calls, []);
  });

  test('forged, tampered or garbage admin cookies → 401', async () => {
    const ctx = makeApp();
    const good = (await signIn(ctx)).split('=')[1];
    const [h, p] = good.split('.');
    const forged = await new SignJWT({ role: 'SUPER_ADMIN', sv: 0 }).setProtectedHeader({ alg: 'HS256' }).setSubject('1')
      .setIssuer('auctionhub-api').setAudience('auctionhub-admin').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode('z'.repeat(48)));
    for (const t of ['garbage', `${h}.${p}.${'A'.repeat(43)}`, forged, 'a b; c', 'x'.repeat(5000)]) {
      assert.equal((await get(ctx.app, '/api/admin/dashboard', `${ADMIN_COOKIE}=${t}`)).status, 401, t.slice(0, 20));
    }
    assert.deepEqual(ctx.calls, []);
  });

  test('idle expiry → 401; the panel loads nothing', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    ctx.clock.now += 31 * 60_000;
    const res = await get(ctx.app, '/api/admin/dashboard', cookie);
    assert.equal(res.status, 401);
    assert.deepEqual(ctx.calls, []);
  });

  test('sign-out ends the session: the same cookie is refused afterwards', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    assert.equal((await get(ctx.app, '/api/admin/session', cookie)).status, 200);
    assert.equal((await post(ctx.app, '/api/admin/auth/logout', {}, [cookie])).status, 204);
    assert.equal((await get(ctx.app, '/api/admin/session', cookie)).status, 401);
  });

  test('account disabled in auctionhub_admins → refused on the next request, cookie still unexpired', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    ctx.repo.rows[0].status = 'DISABLED';
    const res = await get(ctx.app, '/api/admin/dashboard', cookie);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ADMIN_DISABLED');
  });

  test('temporary password → every panel route answers 403 ADMIN_PASSWORD_CHANGE_REQUIRED', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx, 'temp@example.com');
    for (const p of ['/session', '/dashboard', '/auctions']) {
      const res = await get(ctx.app, `/api/admin${p}`, cookie);
      assert.equal(res.status, 403, p);
      assert.equal(res.body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED', p);
    }
    assert.deepEqual(ctx.calls, []);
  });

  test('temporary password → after changing it, the panel opens with the new session; the old one is ended', async () => {
    const ctx = makeApp();
    const old = await signIn(ctx, 'temp@example.com');
    const res = await post(ctx.app, '/api/admin/auth/change-password', { currentPassword: PASSWORD, password: 'Brand-New-Secret-42', confirmPassword: 'Brand-New-Secret-42' }, [old]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await get(ctx.app, '/api/admin/dashboard', old)).status, 401, 'old session ended');
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookieFrom(res))).status, 200);
  });

  test('repeated wrong passwords lock the account (423) and end its open sessions', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    for (let i = 0; i < 5; i += 1) await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: `Wrong-${i}-Password` });
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).status, 401);
    const locked = await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: PASSWORD });
    assert.equal(locked.status, 423);
    assert.deepEqual(ctx.calls, []);
  });

  test('admin sign-in prerequisites missing (table, DB user, secrets, approval) → 503 ADMIN_AUTH_UNAVAILABLE', async () => {
    const { app } = makeApp({ missing: [{ code: 'ADMIN_MIGRATION_NOT_APPLIED', message: 'migration 002' }] });
    const res = await get(app, '/api/admin/dashboard', `${ADMIN_COOKIE}=abc.def.ghi`);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ADMIN_AUTH_UNAVAILABLE');
  });
});

describe('authorization', () => {
  test('VIEWER is a valid admin role: read access to the panel', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx, 'viewer@example.com');
    const res = await get(ctx.app, '/api/admin/session', cookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.admin.role, 'VIEWER');
  });

  test('a session whose role is not an admin role → 403 ADMIN_REQUIRED, nothing loaded', async () => {
    const fake = { authenticate: async () => ({ admin: { id: 9, email: 'x@example.com', fullName: 'X', role: 'USER' }, mustChangePassword: false, session: {}, renewed: null }) };
    const { app, calls } = makeApp({ adminAuthService: fake });
    for (const p of ENDPOINTS) {
      const res = await get(app, `/api/admin${p}`, `${ADMIN_COOKIE}=abc.def.ghi`);
      assert.equal(res.status, 403, p);
      assert.equal(res.body.code, 'ADMIN_REQUIRED', p);
    }
    assert.deepEqual(calls, []);
  });

  test('role manipulation: query, headers and body claiming ADMIN are ignored', async () => {
    const { app } = makeApp();
    const res1 = await request(app).get('/api/admin/session?role=ADMIN&isAdmin=true').set('X-Role', 'ADMIN').set('X-Is-Admin', 'true');
    assert.equal(res1.status, 401);
    const res2 = await request(app).get('/api/admin/session').set('Content-Type', 'application/json').send({ role: 'ADMIN', isAdmin: true, permissions: ['admin:read'] });
    assert.equal(res2.status, 401);
  });

  test('role changed in auctionhub_admins takes effect on the next request (role read from the row, not the token)', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx, 'viewer@example.com');
    ctx.repo.rows[1].role = 'SUPER_ADMIN';
    const res = await get(ctx.app, '/api/admin/session', cookie);
    if (res.status === 200) assert.equal(res.body.data.admin.role, 'SUPER_ADMIN');
    else assert.equal(res.status, 401); // a role change may also end the session; both are safe
  });
});

describe('write enforcement (no delete; Add/Edit gated)', () => {
  // Add/Edit exist since 25 Dec 2026 (POST/PATCH, docs/admin-add-edit-plan.md); DELETE and PUT never do.
  const deletes = [['put', '/api/admin/auctions/1'], ['delete', '/api/admin/auctions/1'], ['delete', '/api/admin/users/2'], ['delete', '/api/admin/blogs/1']];
  const writes = [['post', '/api/admin/auctions'], ['patch', '/api/admin/users/2'], ['post', '/api/admin/users/2/role'], ['patch', '/api/admin/auctions/1']];

  test('no session → 401; DELETE/PUT → 405 for any admin; POST/PATCH stopped by role or CSRF first. Nothing is ever called', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    for (const [m, p] of [...deletes, ...writes]) {
      assert.equal((await request(ctx.app)[m](p).send({ role: 'ADMIN' })).status, 401, `${m} ${p} anon`);
    }
    for (const [m, p] of deletes) {
      const res = await request(ctx.app)[m](p).set('Cookie', [cookie]).send({ role: 'ADMIN' });
      assert.equal(res.status, 405, `${m} ${p} admin`);
      assert.equal(res.body.code, 'METHOD_NOT_ALLOWED');
    }
    for (const [m, p] of writes) {
      const res = await request(ctx.app)[m](p).set('Cookie', [cookie]).send({ role: 'ADMIN' });
      assert.equal(res.status, 403, `${m} ${p} admin`);
      assert.ok(['ADMIN_WRITE_FORBIDDEN', 'CSRF_INVALID'].includes(res.body.code), res.body.code);
    }
    assert.deepEqual(ctx.calls, []);
  });
});

describe('approval gates', () => {
  test('panel not approved → signed-in admin gets 503 ADMIN_UNAVAILABLE; anon still 401', async () => {
    const ctx = makeApp({ approved: false });
    const a = await get(ctx.app, '/api/admin/dashboard', await signIn(ctx));
    assert.equal(a.status, 503);
    assert.equal(a.body.code, 'ADMIN_UNAVAILABLE');
    assert.equal((await get(ctx.app, '/api/admin/dashboard')).status, 401);
    assert.deepEqual(ctx.calls, []);
  });

  test('user directory not approved → 503 ADMIN_USERS_UNAVAILABLE; dashboard keeps non-personal counts only', async () => {
    const ctx = makeApp({ directory: false });
    const cookie = await signIn(ctx);
    for (const p of ['/users', '/users/2']) {
      const res = await get(ctx.app, `/api/admin${p}`, cookie);
      assert.equal(res.status, 503, p);
      assert.equal(res.body.code, 'ADMIN_USERS_UNAVAILABLE');
    }
    assert.ok(!ctx.calls.includes('users.list'));
    const dash = await get(ctx.app, '/api/admin/dashboard', cookie);
    assert.equal(dash.status, 200);
    assert.equal(dash.body.data.users.total, 3);
    const usersJson = JSON.stringify(dash.body.data.users);
    for (const pii of ['@', 'Test User', 'fullName', 'email', 'phone']) assert.ok(!usersJson.includes(pii), `dashboard user figures leak ${pii}`);
    assert.deepEqual((await get(ctx.app, '/api/admin/session', cookie)).body.data.permissions, ['admin:read', 'admins:read']);
  });

  test('users/stats: counts only, available with the directory off; never personal data', async () => {
    const ctx = makeApp({ directory: false });
    const res = await get(ctx.app, '/api/admin/users/stats', await signIn(ctx));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.total, 3);
    const raw = JSON.stringify(res.body);
    for (const pii of ['@', 'Test User', 'fullName', 'email', 'phone', '$2a$']) assert.ok(!raw.includes(pii), `leaks ${pii}`);
  });

  test('notifications → 503 ADMIN_NOTIFICATIONS_UNAVAILABLE (no store exists, nothing invented)', async () => {
    const ctx = makeApp();
    const res = await get(ctx.app, '/api/admin/notifications', await signIn(ctx));
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ADMIN_NOTIFICATIONS_UNAVAILABLE');
  });
});

describe('data safety', () => {
  test('user list and details never include password hashes or tokens, even if the repository returned them', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    for (const p of ['/users', '/users/2']) {
      const res = await get(ctx.app, `/api/admin${p}`, cookie);
      assert.equal(res.status, 200, p);
      const raw = JSON.stringify(res.body);
      for (const bad of ['passwordHash', 'password_hash', '$2a$', 'secret-reset', 'secret-verify', 'reset_password_token', 'email_verification_token']) {
        assert.ok(!raw.includes(bad), `${p} leaks ${bad}`);
      }
    }
    assert.equal((await get(ctx.app, '/api/admin/users/999', cookie)).status, 404);
  });

  test('settings report booleans and durations only (no secrets)', async () => {
    const ctx = makeApp();
    const res = await get(ctx.app, '/api/admin/settings', await signIn(ctx));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.adminAuth, { idleMinutes: 30, maxHours: 8 });
    assert.equal(res.body.data.auth.passwordReset, false);
    const raw = JSON.stringify(res.body);
    for (const secret of [ADMIN_JWT_SECRET, PUBLIC_JWT_SECRET]) assert.ok(!raw.includes(secret));
    assert.ok(!/password"\s*:\s*"/i.test(raw));
  });

  test('access log records admin id, method, path and status: no query string or email', async () => {
    const ctx = makeApp();
    await get(ctx.app, '/api/admin/users?q=user%40example.test', await signIn(ctx));
    assert.deepEqual(ctx.logs, ['[admin] admin=1 GET /api/admin/users → 200']);
  });
});

describe('validation and rate limits', () => {
  test('unknown parameters and SQL-ish sort values → 400, never reach the service', async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx);
    for (const q of ['sort=id;DROP TABLE auctions', 'order=sideways', 'limit=1000', 'unknown=1', 'status=everything', 'from=2026-13-40', 'from=2026-12-31&to=2026-01-01']) {
      const res = await get(ctx.app, `/api/admin/auctions?${q}`, cookie);
      assert.equal(res.status, 400, q);
      assert.equal(res.body.code, 'VALIDATION_ERROR', q);
    }
    assert.equal((await get(ctx.app, '/api/admin/users/abc', cookie)).status, 400);
    assert.equal((await get(ctx.app, '/api/admin/reports?groupBy=password_hash', cookie)).status, 400);
    assert.deepEqual(ctx.calls, []);
  });

  test('per-admin limit → 429 RATE_LIMITED', async () => {
    const ctx = makeApp({ limits: { perAdmin: 2 } });
    const cookie = await signIn(ctx);
    assert.equal((await get(ctx.app, '/api/admin/session', cookie)).status, 200);
    assert.equal((await get(ctx.app, '/api/admin/session', cookie)).status, 200);
    const res = await get(ctx.app, '/api/admin/session', cookie);
    assert.equal(res.status, 429);
    assert.equal(res.body.code, 'RATE_LIMITED');
  });

  test('per-IP limit applies before authentication', async () => {
    const { app } = makeApp({ limits: { perIp: 1 } });
    assert.equal((await get(app, '/api/admin/session')).status, 401);
    assert.equal((await get(app, '/api/admin/session')).status, 429);
  });
});
