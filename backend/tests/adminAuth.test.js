// Independent admin sign-in (src/adminAuth): email + password, no second factor (owner decision 25 Dec 2026).
// In-memory admin table + controllable clock; real JWTs and bcrypt.
// No database connection is opened anywhere in this file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { readFileSync, readdirSync } from 'node:fs';
import { readAdminAuthConfig, ADMIN_COOKIE } from '../src/adminAuth/adminAuth.config.js';
import { createAdminAuthRouter, createDefaultAdminAuthService } from '../src/adminAuth/adminAuth.routes.js';
import { requireAdminSession } from '../src/middleware/requireAdminSession.js';
import { checkAdminAuthPrerequisites, findAdminGrantProblems } from '../src/adminAuth/prerequisites.js';
import { createAdminRepository } from '../src/adminAuth/adminAuth.repository.js';
import { buildProvisioningPlan, describePlan, parseArgs, runProvisioning, temporaryPassword } from '../src/adminAuth/provisioning.js';
import { adminPasswordField } from '../src/adminAuth/adminAuth.schemas.js';
import { hashPassword } from '../src/auth/password.service.js';
import { createTokenService } from '../src/auth/token.service.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { cookieParserForTests, errorHandler } from './helpers/adminAuthHelpers.js';

const ORIGIN = 'http://localhost:5173';
const ENV = {
  NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: 'auctionhub_admin_app', ADMIN_DB_PASSWORD: 'x',
  DB_USER: 'auctionhub_ro', AUTH_DB_USER: 'auctionhub_app', ADMIN_JWT_SECRET: 'a'.repeat(48), JWT_ACCESS_SECRET: 'u'.repeat(48),
  ADMIN_BCRYPT_COST: '12', ADMIN_LOGIN_RATE_PER_EMAIL: '100',
};
const cfg = readAdminAuthConfig(ENV);
const PASSWORD = 'Harbour-Lights-2027';
const HASH = await hashPassword(PASSWORD, 12);

/** Mirrors adminAuth.repository.js semantics against an array (incl. lock-out rules). */
function memoryAdmins(clock) {
  const rows = [
    { id: 1, email: 'ops.lead@example.com', fullName: 'Ops Lead', passwordHash: HASH, role: 'SUPER_ADMIN', status: 'ACTIVE', mustChangePassword: false, failedLoginCount: 0, lockedUntil: 0, sessionVersion: 0 },
    { id: 2, email: 'viewer@example.com', fullName: 'New Viewer', passwordHash: HASH, role: 'VIEWER', status: 'ACTIVE', mustChangePassword: true, failedLoginCount: 0, lockedUntil: 0, sessionVersion: 0 },
    { id: 3, email: 'off@example.com', fullName: 'Off Boarded', passwordHash: HASH, role: 'ADMIN', status: 'DISABLED', mustChangePassword: false, failedLoginCount: 0, lockedUntil: 0, sessionVersion: 0 },
  ];
  const view = (r) => r && ({ ...r, locked: r.lockedUntil > clock.now });
  const calls = { failures: 0, writes: [] };
  return {
    rows, calls,
    findByEmail: async (e) => view(rows.find((r) => r.email === e)),
    findById: async (id) => view(rows.find((r) => r.id === id)),
    recordFailure: async (id, { maxFailures, minutes }) => {
      calls.failures += 1; calls.writes.push('failure');
      const r = rows.find((x) => x.id === id);
      if (r.lockedUntil && r.lockedUntil <= clock.now) { r.failedLoginCount = 0; r.lockedUntil = 0; } // expired lock: fresh count
      r.failedLoginCount += 1;
      if (r.failedLoginCount >= maxFailures) { r.lockedUntil = clock.now + minutes * 60_000; r.sessionVersion += 1; }
    },
    recordSuccess: async (id) => {
      Object.assign(rows.find((x) => x.id === id), { failedLoginCount: 0, lockedUntil: 0 }); calls.writes.push('success');
    },
    bumpSessionVersion: async (id) => { rows.find((x) => x.id === id).sessionVersion += 1; calls.writes.push('bump'); },
    changePassword: async (id, hash) => {
      const r = rows.find((x) => x.id === id);
      Object.assign(r, { passwordHash: hash, mustChangePassword: false, sessionVersion: r.sessionVersion + 1 });
      calls.writes.push('password');
    },
  };
}

function setup({ missing = [], env = {} } = {}) {
  const clock = { now: Date.UTC(2026, 11, 25, 6, 0, 0) };
  const repo = memoryAdmins(clock);
  const c = env ? readAdminAuthConfig({ ...ENV, ...env }) : cfg;
  const overrides = { cfg: c, adminRepo: repo, checkAdminPrerequisites: async () => missing, now: () => clock.now };
  const service = createDefaultAdminAuthService(c, overrides);
  const app = express();
  app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ ...overrides, adminAuthService: service }));
  // Stand-in for the Admin Panel's own router, guarded the way admin.routes.js will be.
  app.get('/api/admin/dashboard', cookieParserForTests(), requireAdminSession(service), (req, res) => res.json({ success: true, data: { adminId: req.admin.id, role: req.admin.role } }));
  app.use(errorHandler);
  return { app, repo, clock, service };
}

async function csrf(app) {
  const r = await request(app).get('/api/admin/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
async function post(app, path, body, { cookies = [] } = {}) {
  const c = await csrf(app);
  return request(app).post(path).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', [c.cookie, ...cookies].join('; ')).send(body);
}
const adminCookie = (res) => (res.headers['set-cookie'] ?? []).find((s) => s.startsWith(`${ADMIN_COOKIE}=`));
const cookiePair = (res) => adminCookie(res)?.split(';')[0];
async function signIn(ctx, email = 'ops.lead@example.com') {
  ctx.clock.now += 30_000;
  const res = await post(ctx.app, '/api/admin/auth/login', { email, password: PASSWORD });
  return { res, cookie: cookiePair(res) };
}
const get = (app, path, cookie) => request(app).get(path).set('Cookie', cookie ? [cookie] : []);

describe('prerequisites (admin access stays off until approved)', () => {
  test('default configuration → every item missing, nothing contacted', async () => {
    let contacted = false;
    const missing = await checkAdminAuthPrerequisites({ cfg: readAdminAuthConfig({}), getPool: () => { contacted = true; return {}; } });
    assert.deepEqual(missing.map((m) => m.code), ['ADMIN_AUTH_NOT_APPROVED', 'ADMIN_DB_USER_NOT_CONFIGURED', 'ADMIN_MIGRATION_NOT_APPLIED', 'ADMIN_JWT_SECRET_NOT_CONFIGURED']);
    assert.equal(contacted, false);
  });

  test('privileged, read and public-auth accounts are refused as the admin DB user', async () => {
    for (const u of ['hado', 'root', 'auctionhub_ro', 'auctionhub_app']) {
      const missing = await checkAdminAuthPrerequisites({ cfg: readAdminAuthConfig({ ...ENV, ADMIN_DB_USER: u }), getPool: () => { throw new Error('must not connect'); } });
      assert.ok(missing.some((m) => m.code === 'ADMIN_DB_USER_FORBIDDEN'), u);
    }
  });

  test('the admin signing secret must differ from the public JWT secret', async () => {
    const same = readAdminAuthConfig({ ...ENV, ADMIN_JWT_SECRET: 'u'.repeat(48) });
    const missing = await checkAdminAuthPrerequisites({ cfg: same });
    assert.ok(missing.some((m) => m.code === 'ADMIN_JWT_SECRET_NOT_CONFIGURED'));
  });

  test('read-only DB checks: grants limited to auctionhub_admins, and the migrated columns', async () => {
    const pool = (grants, cols) => () => ({
      query: async (sql) => (sql.startsWith('SHOW GRANTS') ? [grants.map((g) => ({ g }))] : [cols.map((name) => ({ name }))]),
    });
    const ok = ["GRANT USAGE ON *.* TO `auctionhub_admin_app`@`localhost`", "GRANT SELECT, INSERT, UPDATE ON `aquection_db`.`auctionhub_admins` TO `auctionhub_admin_app`@`localhost`"];
    const cols = ['id', 'email', 'full_name', 'password_hash', 'role', 'status', 'must_change_password', 'failed_login_count', 'locked_until', 'session_version', 'password_changed_at', 'last_login_at'];
    const c = readAdminAuthConfig({ ...ENV, DB_NAME: 'aquection_db', ADMIN_DB_SERVER_PUBLIC_KEY: 'server_public_key.pem' });
    assert.deepEqual(await checkAdminAuthPrerequisites({ cfg: c, getPool: pool(ok, cols) }), []);
    // Without TLS or a pinned server key a new MySQL 8 account can't sign in at all: reported, no connection attempted.
    const noKey = await checkAdminAuthPrerequisites({ cfg: readAdminAuthConfig({ ...ENV, DB_NAME: 'aquection_db' }), getPool: () => { throw new Error('must not connect'); } });
    assert.ok(noKey.map((m) => m.code).includes('ADMIN_DB_TRANSPORT_NOT_CONFIGURED'));
    assert.match((await checkAdminAuthPrerequisites({ cfg: c, getPool: pool(ok, []) }))[0].message, /not found/);
    assert.match((await checkAdminAuthPrerequisites({ cfg: c, getPool: pool(ok, cols.slice(0, -3)) }))[0].message, /missing columns/);
  });

  test('grant checker flags anything beyond SELECT/INSERT/UPDATE on auctionhub_admins', () => {
    const t = (g) => findAdminGrantProblems([g], 'aquection_db');
    assert.deepEqual(t('GRANT SELECT, INSERT, UPDATE ON `aquection_db`.`auctionhub_admins` TO `x`@`h`'), []);
    assert.deepEqual(t('GRANT SELECT (id, email), UPDATE (session_version) ON `aquection_db`.`auctionhub_admins` TO `x`@`h`'), []);
    assert.ok(t('GRANT SELECT ON `aquection_db`.`users` TO `x`@`h`').length, 'users table');
    assert.ok(t('GRANT DELETE ON `aquection_db`.`auctionhub_admins` TO `x`@`h`').length, 'DELETE');
    assert.ok(t('GRANT SELECT ON `aquection_db`.* TO `x`@`h`').length, 'schema-wide');
    assert.ok(t('GRANT ALL PRIVILEGES ON *.* TO `x`@`h`').length, 'server-wide');
  });

  test('missing prerequisites → 503 ADMIN_AUTH_UNAVAILABLE on login and session; status lists them', async () => {
    const ctx = setup({ missing: [{ code: 'ADMIN_AUTH_NOT_APPROVED', message: 'owner approval' }] });
    const login = await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: PASSWORD });
    assert.equal(login.status, 503);
    assert.equal(login.body.code, 'ADMIN_AUTH_UNAVAILABLE');
    assert.equal(ctx.repo.calls.writes.length, 0);
    const status = await request(ctx.app).get('/api/admin/auth/status');
    assert.deepEqual(status.body.data, { available: false, waitingFor: ['owner approval'] });
    assert.equal((await get(ctx.app, '/api/admin/dashboard', `${ADMIN_COOKIE}=abc.def.ghi`)).status, 503);
  });
});

describe('POST /api/admin/auth/login', () => {
  test('success → HttpOnly Secure SameSite=Strict cookie scoped to /api/admin; safe body', async () => {
    const ctx = setup();
    const { res } = await signIn(ctx);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const c = adminCookie(res);
    assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\/api\/admin(;|$)/);
    assert.deepEqual(res.body.data.admin, { id: 1, email: 'ops.lead@example.com', fullName: 'Ops Lead', role: 'SUPER_ADMIN' });
    assert.equal(res.body.data.mustChangePassword, false);
    assert.doesNotMatch(JSON.stringify(res.body), /\$2a\$|totp|passwordHash|sessionVersion/i);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('CSRF and Origin are required', async () => {
    const ctx = setup();
    const noCsrf = await request(ctx.app).post('/api/admin/auth/login').set('Origin', ORIGIN).send({ email: 'ops.lead@example.com', password: PASSWORD });
    assert.equal(noCsrf.status, 403);
    const c = await csrf(ctx.app);
    const evil = await request(ctx.app).post('/api/admin/auth/login').set('Origin', 'https://evil.example').set('X-CSRF-Token', c.token).set('Cookie', c.cookie)
      .send({ email: 'ops.lead@example.com', password: PASSWORD });
    assert.equal(evil.body.code, 'ORIGIN_NOT_ALLOWED');
  });

  test('wrong password and unknown email get the same 401 and message', async () => {
    const ctx = setup();
    const msgs = [];
    for (const body of [
      { email: 'ops.lead@example.com', password: 'Wrong-Password-1' },
      { email: 'nobody@example.com', password: PASSWORD },
    ]) {
      const r = await post(ctx.app, '/api/admin/auth/login', body);
      assert.equal(r.status, 401); assert.equal(r.body.code, 'ADMIN_INVALID_CREDENTIALS');
      msgs.push(r.body.message); assert.equal(adminCookie(r), undefined);
    }
    assert.equal(new Set(msgs).size, 1);
    assert.equal(msgs[0], 'Incorrect email or password.');
    assert.equal(ctx.repo.calls.failures, 1, 'unknown email does not touch the table');
  });

  test('5 failures lock the account (423 even with the right password) and end its sessions', async () => {
    const ctx = setup();
    const { cookie } = await signIn(ctx);
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).status, 200);
    for (let i = 0; i < 5; i += 1) await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: `Wrong-${i}-Password` });
    const locked = await signIn(ctx);
    assert.equal(locked.res.status, 423); assert.equal(locked.res.body.code, 'ADMIN_LOCKED');
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).status, 401, 'existing session ended');
    ctx.clock.now += 16 * 60_000;
    assert.equal((await signIn(ctx)).res.status, 200, 'unlocks after 15 minutes');
  });

  test('after a lock expires, one more wrong password does not lock the account again', async () => {
    const ctx = setup();
    for (let i = 0; i < 5; i += 1) await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: `Wrong-${i}-Password` });
    assert.equal((await signIn(ctx)).res.status, 423);
    ctx.clock.now += 16 * 60_000;
    const typo = await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: 'One-Typo-After-Lock-1' });
    assert.equal(typo.status, 401, 'a fresh count, not an instant re-lock');
    assert.equal(ctx.repo.rows[0].failedLoginCount, 1);
    assert.equal((await signIn(ctx)).res.status, 200);
  });

  test('disabled account → 403 only after the correct password; validation → 400; browser-sent role or code fields refused', async () => {
    const ctx = setup();
    assert.equal((await post(ctx.app, '/api/admin/auth/login', { email: 'off@example.com', password: 'nope-nope-1' })).status, 401);
    assert.equal((await signIn(ctx, 'off@example.com')).res.body.code, 'ADMIN_DISABLED');
    assert.equal((await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com' })).status, 400, 'password missing');
    assert.equal((await post(ctx.app, '/api/admin/auth/login', { email: 'not-an-email', password: PASSWORD })).status, 400);
    for (const extra of [{ role: 'SUPER_ADMIN' }, { isAdmin: true }, { code: '123456' }]) {
      assert.equal((await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: PASSWORD, ...extra })).status, 400, JSON.stringify(extra));
    }
  });

  test('a successful sign-in clears earlier failures (no partial lock carried over)', async () => {
    const ctx = setup();
    for (let i = 0; i < 4; i += 1) await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: `Wrong-${i}-Password` });
    assert.equal((await signIn(ctx)).res.status, 200);
    assert.equal(ctx.repo.rows[0].failedLoginCount, 0);
    await post(ctx.app, '/api/admin/auth/login', { email: 'ops.lead@example.com', password: 'Wrong-again-1' });
    assert.equal((await signIn(ctx)).res.status, 200, 'one new failure does not lock');
  });
});

describe('sessions', () => {
  test('GET /session and a guarded admin route work with the cookie; forged, foreign and missing tokens fail', async () => {
    const ctx = setup();
    const { cookie } = await signIn(ctx);
    const s = await get(ctx.app, '/api/admin/auth/session', cookie);
    assert.equal(s.status, 200);
    assert.equal(s.body.data.admin.role, 'SUPER_ADMIN');
    assert.ok(s.body.data.expiresAt && s.body.data.absoluteExpiresAt);
    assert.deepEqual((await get(ctx.app, '/api/admin/dashboard', cookie)).body.data, { adminId: 1, role: 'SUPER_ADMIN' });

    assert.equal((await get(ctx.app, '/api/admin/dashboard')).body.code, 'ADMIN_SESSION_REQUIRED');
    const [h, p] = cookie.split('=')[1].split('.');
    assert.equal((await get(ctx.app, '/api/admin/dashboard', `${ADMIN_COOKIE}=${h}.${p}.forged`)).status, 401);
    // A public-site access token (other secret, other audience) is not an admin session, in a cookie or a header.
    const userToken = await createTokenService(readAuthConfig({ JWT_ACCESS_SECRET: 'u'.repeat(48) })).signAccess({ id: 1, role: 'ADMIN', passwordHash: HASH });
    assert.equal((await get(ctx.app, '/api/admin/dashboard', `${ADMIN_COOKIE}=${userToken}`)).status, 401);
    assert.equal((await request(ctx.app).get('/api/admin/dashboard').set('Authorization', `Bearer ${userToken}`)).status, 401);
  });

  test('idle timeout 30 min; renewed while active; hard cap 8 h after sign-in', async () => {
    const ctx = setup();
    let { cookie } = await signIn(ctx);
    ctx.clock.now += 31 * 60_000;
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).body.code, 'ADMIN_SESSION_EXPIRED');

    ({ cookie } = await signIn(ctx));
    for (let i = 0; i < 40; i += 1) { // 40 × 20 min > 8 h, active all the time
      ctx.clock.now += 20 * 60_000;
      const r = await get(ctx.app, '/api/admin/dashboard', cookie);
      if (r.status !== 200) { assert.equal(r.body.code, 'ADMIN_SESSION_EXPIRED'); assert.ok(i * 20 >= 7 * 60, `ended after ${i * 20} min`); return; }
      cookie = cookiePair(r) ?? cookie; // renewed cookie
    }
    assert.fail('session never hit the 8-hour cap');
  });

  test('logout → 204, cookie cleared, every session of that admin ends; logout without a session also 204', async () => {
    const ctx = setup();
    const a = await signIn(ctx);
    const b = await signIn(ctx);
    const out = await post(ctx.app, '/api/admin/auth/logout', {}, { cookies: [a.cookie] });
    assert.equal(out.status, 204);
    assert.match(adminCookie(out), /ah_admin=;/);
    assert.equal((await get(ctx.app, '/api/admin/dashboard', a.cookie)).status, 401);
    assert.equal((await get(ctx.app, '/api/admin/dashboard', b.cookie)).status, 401, 'other device too');
    assert.equal((await post(ctx.app, '/api/admin/auth/logout', {})).status, 204);
  });

  test('disabling or locking a signed-in admin takes effect on the next request', async () => {
    const ctx = setup();
    const { cookie } = await signIn(ctx);
    ctx.repo.rows[0].status = 'DISABLED';
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).body.code, 'ADMIN_DISABLED');
    ctx.repo.rows[0].status = 'ACTIVE';
    ctx.repo.rows[0].lockedUntil = ctx.clock.now + 60_000;
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).status, 423);
  });
});

describe('forced password change', () => {
  test('temporary password: only /session and /change-password work until a new password is set', async () => {
    const ctx = setup();
    const { res, cookie } = await signIn(ctx, 'viewer@example.com');
    assert.equal(res.body.data.mustChangePassword, true);
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
    assert.equal((await get(ctx.app, '/api/admin/auth/session', cookie)).status, 200);

    ctx.clock.now += 30_000;
    const bad = await post(ctx.app, '/api/admin/auth/change-password', { currentPassword: PASSWORD, password: 'short1', confirmPassword: 'short1' }, { cookies: [cookie] });
    assert.equal(bad.status, 400);
    const wrong = await post(ctx.app, '/api/admin/auth/change-password', { currentPassword: 'Not-The-Password-9', password: 'Brand-New-Secret-42', confirmPassword: 'Brand-New-Secret-42' }, { cookies: [cookie] });
    assert.equal(wrong.status, 400); assert.equal(wrong.body.details[0].field, 'currentPassword');

    const okRes = await post(ctx.app, '/api/admin/auth/change-password', { currentPassword: PASSWORD, password: 'Brand-New-Secret-42', confirmPassword: 'Brand-New-Secret-42' }, { cookies: [cookie] });
    assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
    assert.equal(okRes.body.data.mustChangePassword, false);
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookie)).status, 401, 'old session ended');
    assert.equal((await get(ctx.app, '/api/admin/dashboard', cookiePair(okRes))).status, 200, 'new session works');
    assert.match(ctx.repo.rows[1].passwordHash, /^\$2a\$12\$/);
  });

  test('admin password policy: 12+ chars, letter, number, not common', () => {
    assert.equal(adminPasswordField.safeParse('Short-pass1').success, false);
    assert.equal(adminPasswordField.safeParse('alllettersonly').success, false);
    assert.equal(adminPasswordField.safeParse('Brand-New-Secret-42').success, true);
  });
});

describe('repository SQL', () => {
  const recorder = () => {
    const sql = [];
    return { sql, repo: createAdminRepository(() => ({ query: async (s, p) => { sql.push({ s: s.replace(/\s+/g, ' ').trim(), p }); return [s.startsWith('SELECT COUNT') ? [{ n: 0 }] : Object.assign([], { affectedRows: 1, insertId: 9 })]; } })) };
  };
  test('touches only auctionhub_admins, parameterised, never DELETE or users', async () => {
    const { sql, repo } = recorder();
    await repo.findByEmail('a@b.co'); await repo.findById(1);
    await repo.recordFailure(1, { maxFailures: 5, minutes: 15 }); await repo.recordSuccess(1);
    await repo.bumpSessionVersion(1); await repo.changePassword(1, '$2a$12$x'); await repo.countAdmins();
    await repo.insertAdmin({ email: 'a@b.co', fullName: 'A B', passwordHash: '$2a$12$x', role: 'VIEWER', status: 'DISABLED' });
    for (const { s } of sql) {
      assert.match(s, /\bauctionhub_admins\b/);
      assert.doesNotMatch(s, /\busers\b|\bDELETE\b|\bDROP\b|\bALTER\b/i);
      assert.doesNotMatch(s, /'a@b\.co'|\$2a\$/, 'values are placeholders, not inlined');
    }
    assert.ok(sql.every(({ s: q }) => !/totp/i.test(q)), 'no second-factor columns');
    assert.match(sql.find((x) => x.s.includes('password_hash = ?')).s, /session_version = session_version \+ 1/, 'password change ends every session');
    const failure = sql.find((x) => x.s.includes('failed_login_count = CASE')).s;
    assert.match(failure, /locked_until <= UTC_TIMESTAMP\(6\) THEN 1/, 'an expired lock restarts the count');
    assert.match(failure, /WHEN locked_until <= UTC_TIMESTAMP\(6\) THEN NULL/, 'and clears the old lock');
  });
  test('no file in src/adminAuth mentions the shared users table in SQL', () => {
    const dir = new URL('../src/adminAuth/', import.meta.url);
    for (const f of readdirSync(dir)) {
      assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /\b(FROM|JOIN|INTO|UPDATE)\s+`?users\b/i, f);
    }
  });
});

describe('provisioning (scripts/provision-admin.js)', () => {
  const pcfg = readAdminAuthConfig(ENV);
  test('plan: normalised email, DISABLED + must change password; bcrypt hash only; the temporary password only in plan.secrets', async () => {
    const plan = await buildProvisioningPlan({ email: ' Ops.Lead@Example.com ', fullName: ' Ops   Lead ', role: 'SUPER_ADMIN' }, pcfg);
    assert.equal(plan.record.email, 'ops.lead@example.com');
    assert.equal(plan.record.fullName, 'Ops Lead');
    assert.equal(plan.record.status, 'DISABLED');
    assert.match(plan.record.passwordHash, /^\$2a\$12\$/);
    assert.deepEqual(Object.keys(plan.record).sort(), ['email', 'fullName', 'passwordHash', 'role', 'status']);
    assert.deepEqual(Object.keys(plan.secrets), ['tempPassword']);
    assert.ok(!JSON.stringify(plan.record).includes(plan.secrets.tempPassword), 'record never holds the plaintext');
    const summary = describePlan(plan);
    assert.doesNotMatch(summary, new RegExp(`${plan.secrets.tempPassword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|\\$2a\\$`));
    assert.ok(adminPasswordField.safeParse(temporaryPassword()).success);
    await assert.rejects(buildProvisioningPlan({ email: 'bad', fullName: 'X Y' }, pcfg));
    await assert.rejects(buildProvisioningPlan({ email: 'a@b.co', fullName: 'X Y', role: 'OWNER' }, pcfg));
    assert.deepEqual(parseArgs(['--email', 'a@b.co', '--name', 'A B', '--role', 'admin']), { email: 'a@b.co', fullName: 'A B', role: 'ADMIN', activate: false, execute: false });
  });

  test('dry run and missing prerequisites write nothing; first account must be SUPER_ADMIN; duplicates refused', async () => {
    const inserted = [];
    const repo = { countAdmins: async () => inserted.length, findByEmail: async (e) => inserted.find((r) => r.email === e) ?? null, insertAdmin: async (r) => { inserted.push(r); return inserted.length; } };
    const viewer = await buildProvisioningPlan({ email: 'v@example.com', fullName: 'V W', role: 'VIEWER' }, pcfg);
    const sa = await buildProvisioningPlan({ email: 'sa@example.com', fullName: 'S A', role: 'SUPER_ADMIN', activate: true }, pcfg);
    const none = async () => [];
    assert.deepEqual(await runProvisioning({ plan: sa, repo, checkPrerequisites: none, execute: false }), { executed: false, missing: [] });
    const blocked = await runProvisioning({ plan: sa, repo, checkPrerequisites: async () => [{ code: 'ADMIN_AUTH_NOT_APPROVED', message: 'm' }], execute: true });
    assert.equal(blocked.executed, false);
    assert.equal(inserted.length, 0);
    await assert.rejects(runProvisioning({ plan: viewer, repo, checkPrerequisites: none, execute: true }), /SUPER_ADMIN/);
    assert.equal((await runProvisioning({ plan: sa, repo, checkPrerequisites: none, execute: true })).executed, true);
    await assert.rejects(runProvisioning({ plan: sa, repo, checkPrerequisites: none, execute: true }), /already exists/);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].status, 'ACTIVE');
  });
});
