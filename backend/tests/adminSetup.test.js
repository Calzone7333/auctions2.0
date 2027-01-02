// First Super Admin setup (src/adminAuth/adminSetup.service.js): private key, four fields, once only.
// In-memory table; no database connection. The real-MySQL checks are in integration.localdb.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { createAdminAuthRouter } from '../src/adminAuth/adminAuth.routes.js';
import { createAdminRepository } from '../src/adminAuth/adminAuth.repository.js';
import { errorHandler } from './helpers/adminAuthHelpers.js';

const ORIGIN = 'http://localhost:5173';
const KEY = 'k'.repeat(43);
const ENV = { NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: 'auctionhub_admin_app', ADMIN_DB_PASSWORD: 'x', ADMIN_JWT_SECRET: 'a'.repeat(48), ADMIN_SETUP_KEY: KEY };
const BODY = { fullName: '  Asha   Raman ', email: ' Owner@Example.COM', password: 'Harbour-Lights-2027', confirmPassword: 'Harbour-Lights-2027' };

function setup({ env = {}, missing = [], rows = [], limits } = {}) {
  const calls = { reads: 0, prereq: 0, logs: [] };
  const repo = {
    countAdmins: async () => { calls.reads += 1; return rows.length; },
    createFirstSuperAdmin: async (r) => { if (rows.length) return null; rows.push({ id: 1, role: 'SUPER_ADMIN', status: 'ACTIVE', mustChangePassword: false, sessionVersion: 0, failedLoginCount: 0, locked: false, ...r }); return 1; },
    findByEmail: async (e) => rows.find((r) => r.email === e),
    recordSuccess: async () => {}, recordFailure: async () => {},
  };
  const cfg = { ...readAdminAuthConfig({ ...ENV, ...env }), ...(limits ? { setupRateLimit: limits } : {}) };
  const app = express(); app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ cfg, adminRepo: repo, checkAdminPrerequisites: async () => { calls.prereq += 1; return missing; }, log: (l) => calls.logs.push(l) }));
  app.use(errorHandler);
  return { app, rows, calls };
}
const status = (app, key) => { const r = request(app).get('/api/admin/auth/setup'); return key === undefined ? r : r.set('X-Admin-Setup-Key', key); };
async function send(app, path, body, { key = KEY, csrf = true, origin = ORIGIN } = {}) {
  const c = await request(app).get('/api/admin/auth/csrf');
  const r = request(app).post(`/api/admin/auth${path}`).set('Origin', origin);
  if (key !== null) r.set('X-Admin-Setup-Key', key);
  if (csrf) r.set('X-CSRF-Token', c.body.data.csrfToken).set('Cookie', c.headers['set-cookie'][0].split(';')[0]);
  return r.send(body);
}

describe('who can open setup', () => {
  test('off by default; weak keys and keys equal to a signing secret are not accepted', async () => {
    for (const k of ['', 'short', 'x'.repeat(42), 'a'.repeat(48)]) {
      const { app, calls } = setup({ env: { ADMIN_SETUP_KEY: k } });
      assert.equal((await status(app, k)).body.data.open, false, k);
      const res = await send(app, '/setup', BODY, { key: k });
      assert.equal(res.status, 403); assert.equal(res.body.code, 'ADMIN_SETUP_CLOSED');
      assert.equal(calls.prereq + calls.reads, 0);
    }
  });
  test('missing or wrong key → closed, before the body or the database is looked at', async () => {
    for (const k of [null, 'z'.repeat(43)]) {
      const { app, rows, calls } = setup();
      assert.deepEqual((await status(app, k ?? undefined)).body.data, { open: false });
      for (const body of [BODY, {}]) { const res = await send(app, '/setup', body, { key: k }); assert.equal(res.status, 403); assert.equal(res.body.code, 'ADMIN_SETUP_CLOSED'); }
      assert.equal(rows.length, 0); assert.equal(calls.reads + calls.prereq, 0);
    }
  });
  test('missing prerequisites → 503 for the key holder; nothing for anyone else', async () => {
    const { app, rows } = setup({ missing: [{ code: 'ADMIN_MIGRATION_NOT_APPLIED', message: 'migration 002' }] });
    assert.equal((await status(app, KEY)).status, 503); assert.equal((await send(app, '/setup', BODY)).status, 503);
    assert.deepEqual((await status(app, 'z'.repeat(43))).body.data, { open: false }); assert.equal(rows.length, 0);
  });
  test('CSRF, Origin and rate limits apply', async () => {
    const { app, rows } = setup({ limits: { windowMs: 60_000, check: 2, create: 3 } });
    assert.equal((await send(app, '/setup', BODY, { csrf: false })).body.code, 'CSRF_INVALID');
    assert.equal((await send(app, '/setup', BODY, { origin: 'https://evil.example' })).body.code, 'ORIGIN_NOT_ALLOWED');
    assert.equal((await send(app, '/setup', BODY, { key: 'z'.repeat(43) })).status, 403);
    assert.equal((await send(app, '/setup', BODY)).status, 429); assert.equal(rows.length, 0);
    await status(app, 'z'); await status(app, 'z'); assert.equal((await status(app, 'z')).status, 429);
  });
});

describe('creating the account', () => {
  test('201: SUPER_ADMIN, active, bcrypt hash, normalised; no hash, key, password or session in the answer or log', async () => {
    const { app, rows, calls } = setup();
    assert.equal((await status(app, KEY)).body.data.open, true);
    const res = await send(app, '/setup', BODY);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, { admin: { id: 1, email: 'owner@example.com', fullName: 'Asha Raman', role: 'SUPER_ADMIN' }, nextStep: 'LOGIN' });
    assert.match(rows[0].passwordHash, /^\$2a\$12\$.{53}$/);
    assert.ok(!(res.headers['set-cookie'] ?? []).some((c) => c.startsWith('ah_admin=')));
    // The setup notice plus its audit line (admin.audit.js): neither carries the email, password, key or hash.
    assert.equal(calls.logs.length, 2); for (const l of calls.logs) assert.doesNotMatch(l, /owner@|Harbour|kkkk|\$2a/);
    assert.match(calls.logs[1], /^\[admin-audit\] .*"action":"admin\.setup"/);
    const login = await send(app, '/login', { email: 'owner@example.com', password: BODY.password });
    assert.equal(login.status, 200, JSON.stringify(login.body)); assert.equal(login.body.data.mustChangePassword, false); assert.equal(login.body.data.admin.role, 'SUPER_ADMIN');
  });
  test('closed for good afterwards, whatever the first admin\'s role or status becomes', async () => {
    const { app, rows } = setup(); await send(app, '/setup', BODY);
    for (const change of [{}, { status: 'DISABLED' }, { role: 'VIEWER' }]) {
      Object.assign(rows[0], change);
      assert.equal((await status(app, KEY)).body.data.open, false);
      const again = await send(app, '/setup', { ...BODY, email: 'second@example.com' });
      assert.equal(again.status, 403); assert.equal(again.body.code, 'ADMIN_SETUP_CLOSED');
    }
    assert.equal(rows.length, 1);
  });
  test('two submissions at once: exactly one account', async () => {
    const { app, rows } = setup();
    const res = await Promise.all([send(app, '/setup', BODY), send(app, '/setup', { ...BODY, email: 'second@example.com' })]);
    assert.deepEqual(res.map((r) => r.status).sort(), [201, 403]); assert.equal(rows.length, 1);
  });
  test('validation: each bad field is named; a role or any other field is refused', async () => {
    const { app, rows } = setup();
    const bad = async (change, field) => { const r = await send(app, '/setup', { ...BODY, ...change }); assert.equal(r.status, 400, field); if (field) assert.ok(r.body.details.some((d) => d.field === field), JSON.stringify(r.body)); };
    await bad({ fullName: 'A' }, 'fullName'); await bad({ email: 'nope' }, 'email'); await bad({ confirmPassword: 'Other-Lights-2027' }, 'confirmPassword');
    for (const p of ['Short-1', 'only-letters-here', '123456789012345', 'My-raman-pass-2027', 'Owner-pass-20277']) await bad({ password: p, confirmPassword: p }, 'password');
    await bad({ role: 'SUPER_ADMIN' }); await bad({ status: 'ACTIVE' }); assert.equal(rows.length, 0);
  });
});

test('SQL: named lock, INSERT only while the table is empty, only auctionhub_admins, values as parameters', async () => {
  const run = async (affectedRows, lockOk = 1) => {
    const log = []; const conn = { query: async (s, p) => { log.push({ s: s.replace(/\s+/g, ' ').trim(), p }); return /GET_LOCK/.test(s) ? [[{ ok: lockOk }]] : [{ affectedRows, insertId: 7 }]; }, release: () => log.push({ s: 'RELEASE' }) };
    const repo = createAdminRepository(() => ({ getConnection: async () => conn }));
    const id = await repo.createFirstSuperAdmin({ email: 'a@b.co', fullName: 'A B', passwordHash: '$2a$12$x' }).catch((e) => e.message); return { id, log };
  };
  const { id, log } = await run(1); assert.equal(id, 7);
  assert.deepEqual(log.map((l) => /GET_LOCK|INSERT|RELEASE_LOCK|RELEASE$/.exec(l.s)[0]), ['GET_LOCK', 'INSERT', 'RELEASE_LOCK', 'RELEASE']);
  assert.match(log[1].s, /^INSERT INTO auctionhub_admins .*'SUPER_ADMIN', 'ACTIVE', 0, UTC_TIMESTAMP\(6\) FROM DUAL WHERE NOT EXISTS \(SELECT 1 FROM auctionhub_admins\)$/);
  assert.deepEqual(log[1].p, ['a@b.co', 'A B', '$2a$12$x']);
  assert.equal((await run(0)).id, null, 'someone was first');
  const busy = await run(1, 0); assert.match(busy.id, /busy/); assert.ok(!busy.log.some((l) => /INSERT/.test(l.s)));
});
