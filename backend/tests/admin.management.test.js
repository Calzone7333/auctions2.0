// Admin roles and admin-account management (Phase 3/4, 31 Dec 2026). In memory only: the real admin session service
// and the real /api/admin router over a fake auctionhub_admins; no database connection is opened, no account is created
// anywhere but in these arrays.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { SignJWT } from 'jose';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { readDevPreviewConfig } from '../src/admin/devPreview.js';
import { readAdminAuthConfig, ADMIN_COOKIE } from '../src/adminAuth/adminAuth.config.js';
import { createAdminAuthRouter, createDefaultAdminAuthService } from '../src/adminAuth/adminAuth.routes.js';
import { createAdminManagementService, temporaryPassword } from '../src/adminAuth/adminManagement.service.js';
import { adminPasswordField } from '../src/adminAuth/adminAuth.schemas.js';
import { registerSchema } from '../src/auth/auth.schemas.js';
import { hashPassword, verifyPassword } from '../src/auth/password.service.js';
import { createLogAuditSink } from '../src/admin/admin.audit.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const ENV = {
  NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: 'auctionhub_admin_app', ADMIN_DB_PASSWORD: 'x',
  DB_USER: 'auctionhub_ro', AUTH_DB_USER: 'auctionhub_app', ADMIN_JWT_SECRET: 'a'.repeat(48), JWT_ACCESS_SECRET: 'u'.repeat(48),
  ADMIN_BCRYPT_COST: '12', ADMIN_LOGIN_RATE_PER_EMAIL: '100', ADMIN_LOGIN_RATE_PER_IP: '500',
};
const cfg = readAdminAuthConfig(ENV);
const PASSWORD = 'Harbour-Lights-2027';
const HASH = await hashPassword(PASSWORD, 12);

/** auctionhub_admins in an array, with the same rules as adminAuth.repository.js for what these tests touch. */
function memoryAdmins(clock) {
  const row = (id, email, role, status = 'ACTIVE') => ({ id, email, fullName: `Admin ${id}`, passwordHash: HASH, role, status, mustChangePassword: false, lockedUntil: 0, sessionVersion: 0, createdBy: null, disabledReason: null });
  const rows = [row(1, 'owner@example.invalid', 'SUPER_ADMIN'), row(2, 'ops@example.invalid', 'ADMIN'), row(3, 'viewer@example.invalid', 'VIEWER'), row(4, 'second.owner@example.invalid', 'SUPER_ADMIN')];
  const view = (r) => r && ({ ...r, locked: r.lockedUntil > clock.now });
  const find = (id) => rows.find((r) => r.id === Number(id));
  const locks = { held: 0, max: 0 };
  return {
    rows, locks,
    findByEmail: async (e) => view(rows.find((r) => r.email === e)),
    findById: async (id) => view(find(id)),
    recordFailure: async () => {},
    recordSuccess: async () => {},
    bumpSessionVersion: async (id) => { find(id).sessionVersion += 1; },
    changePassword: async () => {},
    listAdmins: async () => rows.map(({ passwordHash: _h, sessionVersion: _v, ...r }) => r),
    withManagementLock: async (fn) => {
      locks.held += 1; locks.max = Math.max(locks.max, locks.held);
      try { return await fn({ query: () => { throw new Error('the fake has no SQL'); } }); } finally { locks.held -= 1; }
    },
    insertAdmin: async ({ email, fullName, passwordHash, role, status, createdBy }) => {
      if (rows.some((r) => r.email === email)) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
      const id = rows.length + 1;
      rows.push({ ...row(id, email, role, status), fullName, passwordHash, mustChangePassword: true, createdBy });
      return id;
    },
    updateRole: async (id, role) => { const r = find(id); if (r.role === role) return false; r.role = role; r.sessionVersion += 1; return true; },
    setStatus: async (id, status, reason) => {
      const r = find(id); if (r.status === status) return false;
      Object.assign(r, { status, disabledReason: status === 'DISABLED' ? reason : null });
      if (status === 'DISABLED') r.sessionVersion += 1;
      return true;
    },
  };
}

function setup({ managementApproved = true } = {}) {
  const clock = { now: Date.UTC(2026, 11, 31, 6, 0, 0) };
  const repo = memoryAdmins(clock);
  const lines = [];
  const audit = createLogAuditSink((l) => lines.push(l));
  const overrides = { cfg, adminRepo: repo, checkAdminPrerequisites: async () => [], now: () => clock.now, audit, log: () => {} };
  const auth = createDefaultAdminAuthService(cfg, overrides);
  const app = express();
  app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ ...overrides, adminAuthService: auth }));
  app.use('/api/admin', createAdminRouter({
    adminAuthService: auth, adminAuthCfg: cfg, audit,
    adminCfg: { isProd: false, panelApproved: true, userDirectoryApproved: false, writesApproved: false, pricingWritesApproved: false, managementApproved },
    adminManagementService: createAdminManagementService({ cfg, repo, audit, now: () => clock.now }),
    adminService: {}, insightsService: { adminTableExists: async () => true }, checks: { registration: async () => [], passwordReset: async () => [] },
    devPreviewCfg: readDevPreviewConfig({}), writeService: {}, pricingService: {}, writerCheck: async () => ['off'], mediaHosts: [], log: () => {},
  }));
  app.use(errorHandler);
  return { app, repo, clock, lines, audits: () => lines.map((l) => JSON.parse(l.replace('[admin-audit] ', ''))) };
}

async function csrf(app) {
  const r = await request(app).get('/api/admin/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
async function signIn(ctx, email) {
  ctx.clock.now += 1000;
  const c = await csrf(ctx.app);
  const res = await request(ctx.app).post('/api/admin/auth/login').set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', c.cookie)
    .send({ email, password: PASSWORD });
  assert.equal(res.status, 200, `sign-in ${email}`);
  return res.headers['set-cookie'].find((s) => s.startsWith(`${ADMIN_COOKIE}=`)).split(';')[0];
}
async function send(app, method, path, body, session) {
  const c = await csrf(app);
  const r = request(app)[method](`/api/admin${path}`).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', [c.cookie, ...(session ? [session] : [])].join('; '));
  return body === undefined ? r : r.send(body);
}
const get = (app, path, session) => request(app).get(`/api/admin${path}`).set('Cookie', session ? [session] : []);
/** A token shaped like the public site's member access token (its own secret), as a member's browser would hold it. */
const memberToken = () => new SignJWT({ role: 'USER', typ: 'access' }).setProtectedHeader({ alg: 'HS256' }).setSubject('1')
  .setIssuer('auctionhub-api').setAudience('auctionhub-web').setIssuedAt().setExpirationTime('15m').sign(new TextEncoder().encode(ENV.JWT_ACCESS_SECRET));
const NEW_ADMIN = { fullName: 'Priya Raman', email: 'Priya.Raman@Example.invalid', role: 'ADMIN' };

describe('API security matrix (direct API calls, no frontend)', () => {
  test('no token → 401 on read, write and admin-management routes', async () => {
    const { app, repo } = setup();
    for (const p of ['/session', '/admins', '/settings']) assert.equal((await get(app, p)).status, 401, p);
    assert.equal((await send(app, 'post', '/admins', NEW_ADMIN)).status, 401);
    assert.equal(repo.rows.length, 4);
  });

  test('a member (public site) token is never accepted: as a Bearer header or in the admin cookie → 401', async () => {
    const { app } = setup();
    const t = await memberToken();
    const bearer = await request(app).get('/api/admin/admins').set('Authorization', `Bearer ${t}`);
    assert.equal(bearer.status, 401); assert.equal(bearer.body.code, 'ADMIN_SESSION_REQUIRED');
    const cookie = await get(app, '/admins', `${ADMIN_COOKIE}=${t}`);
    assert.equal(cookie.status, 401); assert.equal(cookie.body.code, 'ADMIN_SESSION_REQUIRED');
  });

  test('invalid, tampered and expired admin tokens → 401', async () => {
    const ctx = setup();
    assert.equal((await get(ctx.app, '/session', `${ADMIN_COOKIE}=not.a.token`)).status, 401);
    const s = await signIn(ctx, 'owner@example.invalid');
    const tampered = `${s.slice(0, -3)}${s.endsWith('A') ? 'B' : 'A'}xx`;
    assert.equal((await get(ctx.app, '/session', tampered)).status, 401);
    ctx.clock.now += 31 * 60_000; // idle timeout is 30 minutes
    const expired = await get(ctx.app, '/session', s);
    assert.equal(expired.status, 401); assert.equal(expired.body.code, 'ADMIN_SESSION_EXPIRED');
  });

  test('ADMIN and VIEWER calling SUPER_ADMIN APIs → 403 SUPER_ADMIN_REQUIRED', async () => {
    const ctx = setup();
    for (const email of ['ops@example.invalid', 'viewer@example.invalid']) {
      const s = await signIn(ctx, email);
      assert.equal((await get(ctx.app, '/admins', s)).body.code, 'SUPER_ADMIN_REQUIRED', email);
      const w = await send(ctx.app, 'post', '/admins', NEW_ADMIN, s);
      assert.equal(w.status, 403); assert.equal(w.body.code, 'SUPER_ADMIN_REQUIRED');
      assert.equal((await send(ctx.app, 'patch', '/admins/3/role', { role: 'ADMIN' }, s)).status, 403);
    }
    // Pricing writes (also SUPER_ADMIN only): tests/admin.pricing.routes.test.js.
    assert.equal(ctx.repo.rows.length, 4);
  });

  test('authorized ADMIN operation (panel read) and SUPER_ADMIN operations are allowed', async () => {
    const ctx = setup();
    const admin = await signIn(ctx, 'ops@example.invalid');
    const a = await get(ctx.app, '/session', admin);
    assert.equal(a.status, 200);
    assert.ok(!a.body.data.permissions.includes('admins:read'));
    const owner = await signIn(ctx, 'owner@example.invalid');
    const s = await get(ctx.app, '/session', owner);
    assert.ok(s.body.data.permissions.includes('admins:manage'));
    assert.equal(s.body.data.features.adminManagement, true);
    const list = await get(ctx.app, '/admins', owner);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 4);
    assert.ok(list.body.data.every((r) => !('passwordHash' in r) && !('sessionVersion' in r)));
  });

  test('admin-management changes need CSRF; DELETE does not exist (405)', async () => {
    const ctx = setup();
    const owner = await signIn(ctx, 'owner@example.invalid');
    const noCsrf = await request(ctx.app).post('/api/admin/admins').set('Origin', ORIGIN).set('Cookie', owner).send(NEW_ADMIN);
    assert.equal(noCsrf.status, 403);
    assert.equal((await send(ctx.app, 'delete', '/admins/2', undefined, owner)).status, 405);
    assert.equal(ctx.repo.rows.length, 4);
  });
});

describe('SUPER_ADMIN manages ADMIN and VIEWER accounts', () => {
  test('switched off (ADMIN_MANAGEMENT_APPROVED unset) → list works, every change 503, nothing written', async () => {
    const ctx = setup({ managementApproved: false });
    const owner = await signIn(ctx, 'owner@example.invalid');
    assert.equal((await get(ctx.app, '/admins', owner)).status, 200);
    const s = await get(ctx.app, '/session', owner);
    assert.ok(s.body.data.permissions.includes('admins:read') && !s.body.data.permissions.includes('admins:manage'));
    for (const [m, p, b] of [['post', '/admins', NEW_ADMIN], ['patch', '/admins/2/role', { role: 'VIEWER' }], ['patch', '/admins/2/status', { status: 'DISABLED' }]]) {
      const r = await send(ctx.app, m, p, b, owner);
      assert.equal(r.status, 503, p); assert.equal(r.body.code, 'ADMIN_MANAGEMENT_DISABLED');
    }
    assert.equal(ctx.repo.rows.length, 4);
    assert.equal(ctx.repo.rows[1].role, 'ADMIN');
  });

  test('create: ADMIN, starts DISABLED, must change password; temporary password shown once, only its hash stored, nothing personal audited', async () => {
    const ctx = setup();
    const owner = await signIn(ctx, 'owner@example.invalid');
    const r = await send(ctx.app, 'post', '/admins', NEW_ADMIN, owner);
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.data.admin, { id: 5, email: 'priya.raman@example.invalid', fullName: 'Priya Raman', role: 'ADMIN', status: 'DISABLED', mustChangePassword: true });
    const temp = r.body.data.temporaryPassword;
    assert.ok(adminPasswordField.safeParse(temp).success);
    const stored = ctx.repo.rows[4];
    assert.equal(stored.createdBy, 1);
    assert.notEqual(stored.passwordHash, temp);
    assert.ok(await verifyPassword(temp, stored.passwordHash));
    const entry = ctx.audits().find((a) => a.action === 'admins.create');
    assert.deepEqual({ adminId: entry.adminId, key: entry.key, outcome: entry.outcome }, { adminId: 1, key: '5', outcome: 'DISABLED' });
    assert.ok(!ctx.lines.join('\n').includes(temp) && !ctx.lines.join('\n').includes('priya'));
    // A DISABLED account can't sign in until it is activated.
    assert.equal((await send(ctx.app, 'patch', '/admins/5/status', { status: 'ACTIVE' }, owner)).body.data.changed, true);
  });

  test('create refuses SUPER_ADMIN, a password or any other field, and a duplicate email', async () => {
    const ctx = setup();
    const owner = await signIn(ctx, 'owner@example.invalid');
    for (const body of [{ ...NEW_ADMIN, role: 'SUPER_ADMIN' }, { ...NEW_ADMIN, password: 'Chosen-By-Browser-1' }, { ...NEW_ADMIN, createdBy: 9 }, { ...NEW_ADMIN, status: 'ACTIVE' }]) {
      assert.equal((await send(ctx.app, 'post', '/admins', body, owner)).status, 400, JSON.stringify(body));
    }
    const dup = await send(ctx.app, 'post', '/admins', { ...NEW_ADMIN, email: 'OPS@example.invalid' }, owner);
    assert.equal(dup.status, 409); assert.equal(dup.body.code, 'ADMIN_EMAIL_TAKEN');
    assert.equal(ctx.repo.rows.length, 4);
  });

  test('role ADMIN ⇄ VIEWER and disable end that admin\'s sessions at once; each change is audited', async () => {
    const ctx = setup();
    const owner = await signIn(ctx, 'owner@example.invalid');
    const ops = await signIn(ctx, 'ops@example.invalid');
    assert.equal((await get(ctx.app, '/session', ops)).status, 200);
    const role = await send(ctx.app, 'patch', '/admins/2/role', { role: 'VIEWER' }, owner);
    assert.deepEqual(role.body.data, { id: 2, role: 'VIEWER', changed: true });
    assert.equal((await get(ctx.app, '/session', ops)).status, 401);
    const opsAgain = await signIn(ctx, 'ops@example.invalid');
    assert.equal((await get(ctx.app, '/session', opsAgain)).body.data.admin.role, 'VIEWER');
    const off = await send(ctx.app, 'patch', '/admins/2/status', { status: 'DISABLED', reason: 'offboarded' }, owner);
    assert.equal(off.body.data.changed, true);
    assert.equal(ctx.repo.rows[1].disabledReason, 'offboarded');
    assert.equal((await get(ctx.app, '/session', opsAgain)).status, 401);
    assert.deepEqual(ctx.audits().filter((a) => a.action.startsWith('admins.')).map((a) => [a.action, a.key, a.outcome]),
      [['admins.role', '2', 'VIEWER'], ['admins.status', '2', 'DISABLED']]);
  });

  test('no self-change, SUPER_ADMIN accounts are protected, unknown id → 404, bad ids → 400', async () => {
    const ctx = setup();
    const owner = await signIn(ctx, 'owner@example.invalid');
    assert.equal((await send(ctx.app, 'patch', '/admins/1/status', { status: 'DISABLED' }, owner)).body.code, 'ADMIN_SELF_CHANGE');
    assert.equal((await send(ctx.app, 'patch', '/admins/1/role', { role: 'VIEWER' }, owner)).body.code, 'ADMIN_SELF_CHANGE');
    assert.equal((await send(ctx.app, 'patch', '/admins/4/status', { status: 'DISABLED' }, owner)).body.code, 'ADMIN_TARGET_PROTECTED');
    assert.equal((await send(ctx.app, 'patch', '/admins/4/role', { role: 'ADMIN' }, owner)).body.code, 'ADMIN_TARGET_PROTECTED');
    assert.equal((await send(ctx.app, 'patch', '/admins/3/role', { role: 'SUPER_ADMIN' }, owner)).status, 400);
    assert.equal((await send(ctx.app, 'patch', '/admins/99/role', { role: 'ADMIN' }, owner)).status, 404);
    for (const id of ['0', 'abc', '1e3', '-1']) assert.equal((await send(ctx.app, 'patch', `/admins/${id}/role`, { role: 'ADMIN' }, owner)).status, 400, id);
    assert.deepEqual(ctx.repo.rows.map((r) => [r.role, r.status]), [['SUPER_ADMIN', 'ACTIVE'], ['ADMIN', 'ACTIVE'], ['VIEWER', 'ACTIVE'], ['SUPER_ADMIN', 'ACTIVE']]);
  });

  test('the actor is re-checked inside the lock: a SUPER_ADMIN disabled a moment ago can change nothing', async () => {
    const repo = memoryAdmins({ now: 0 });
    const lines = [];
    const svc = createAdminManagementService({ cfg, repo, audit: createLogAuditSink((l) => lines.push(l)) });
    repo.rows[0].status = 'DISABLED'; // the session was valid when the request started
    await assert.rejects(svc.setRole({ id: 1, role: 'SUPER_ADMIN' }, 2, 'VIEWER'), { code: 'SUPER_ADMIN_REQUIRED' });
    await assert.rejects(svc.create({ id: 1, role: 'SUPER_ADMIN' }, { ...NEW_ADMIN, activate: false }), { code: 'SUPER_ADMIN_REQUIRED' });
    assert.equal(repo.rows[1].role, 'ADMIN');
    assert.equal(repo.rows.length, 4);
    assert.deepEqual(lines, []);
  });

  test('temporary passwords are random and always meet the admin password rules', () => {
    const seen = new Set(Array.from({ length: 200 }, temporaryPassword));
    assert.equal(seen.size, 200);
    for (const p of seen) assert.ok(adminPasswordField.safeParse(p).success, p);
  });
});

describe('sign-in audit (no email, password or IP in the log)', () => {
  test('success, wrong password, unknown account, disabled account, logout', async () => {
    const ctx = setup();
    ctx.repo.rows[2].status = 'DISABLED';
    const session = await signIn(ctx, 'owner@example.invalid');
    const login = async (email, password) => {
      const c = await csrf(ctx.app);
      return request(ctx.app).post('/api/admin/auth/login').set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', c.cookie).send({ email, password });
    };
    assert.equal((await login('ops@example.invalid', 'Wrong-Password-99')).status, 401);
    assert.equal((await login('nobody@example.invalid', 'Wrong-Password-99')).status, 401);
    assert.equal((await login('viewer@example.invalid', PASSWORD)).status, 403);
    const c = await csrf(ctx.app);
    await request(ctx.app).post('/api/admin/auth/logout').set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', [c.cookie, session].join('; '));
    assert.deepEqual(ctx.audits().map((a) => [a.action, a.adminId, a.outcome]), [
      ['admin.login', 1, undefined],
      ['admin.login.failed', 2, 'ADMIN_INVALID_CREDENTIALS'],
      ['admin.login.failed', null, 'UNKNOWN_ACCOUNT'],
      ['admin.login.failed', 3, 'ADMIN_DISABLED'],
      ['admin.logout', 1, undefined],
    ]);
    const log = ctx.lines.join('\n');
    for (const secret of ['@example.invalid', PASSWORD, 'Wrong-Password-99', '127.0.0.1', '::1']) assert.ok(!log.includes(secret), secret);
  });

  test('an audit failure never changes the sign-in answer', async () => {
    const clock = { now: Date.UTC(2026, 11, 31, 6, 0, 0) };
    const repo = memoryAdmins(clock);
    const auth = createDefaultAdminAuthService(cfg, { cfg, adminRepo: repo, checkAdminPrerequisites: async () => [], now: () => clock.now, audit: () => { throw new Error('log down'); } });
    const errors = [];
    const original = console.error; console.error = (m) => errors.push(m);
    try {
      const r = await auth.login({ email: 'owner@example.invalid', password: PASSWORD });
      assert.equal(r.admin.id, 1);
      await assert.rejects(auth.login({ email: 'owner@example.invalid', password: 'nope-nope-1' }), { code: 'ADMIN_INVALID_CREDENTIALS' });
    } finally { console.error = original; }
    assert.equal(errors.length, 2);
  });
});

describe('members can never become admins through registration', () => {
  test('public registration rejects role or account fields (strict schema); the insert hard-codes USER', async () => {
    const base = { fullName: 'Asha Kumar', email: 'asha@example.invalid', password: 'Harbour-Lights-2027', confirmPassword: 'Harbour-Lights-2027' };
    for (const extra of [{ role: 'ADMIN' }, { role: 'SUPER_ADMIN' }, { accountType: 'PREMIUM' }, { isAdmin: true }]) {
      const r = registerSchema.safeParse({ ...base, ...extra });
      assert.equal(r.success, false, JSON.stringify(extra));
      assert.ok(r.error.issues.some((i) => i.code === 'unrecognized_keys'), JSON.stringify(extra));
    }
    const { readFile } = await import('node:fs/promises');
    const repoSrc = await readFile(new URL('../src/auth/account.repository.js', import.meta.url), 'utf8');
    assert.match(repoSrc, /VALUES \(\?, \?, \?, 'USER', 'FREE'/);
  });
});
