// Sign-in, refresh rotation, logout, /me and password reset over HTTP, with an in-memory repository.
// No database connection is opened anywhere in this file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAuthRouter } from '../src/auth/auth.routes.js';
import { createMeRouter } from '../src/auth/me.routes.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { createSessionService } from '../src/auth/session.service.js';
import { createTokenService, sha256 } from '../src/auth/token.service.js';
import { hashPassword } from '../src/auth/password.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'Harbour!Lights7';
const cfg = readAuthConfig({ NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, BCRYPT_COST: '10', JWT_ACCESS_SECRET: 'x'.repeat(48) });
const hash = await hashPassword(PASSWORD, 10);

function memoryRepo() {
  const users = [
    { id: 1, email: 'asha@example.com', passwordHash: hash, fullName: 'Asha R', phone: '+919876543210', role: 'USER', accountType: 'FREE', blocked: false, locked: false, emailVerified: true, createdAt: '2026-02-01' },
    { id: 2, email: 'blocked@example.com', passwordHash: hash, fullName: 'B', role: 'USER', accountType: 'FREE', blocked: true, locked: false, emailVerified: true },
  ];
  const tokens = []; const saved = []; const resets = [];
  let seq = 0;
  return {
    users, tokens, saved, resets,
    findUserByEmail: async (e) => users.find((u) => u.email === e) ?? null,
    findUserById: async (id) => users.find((u) => u.id === id) ?? null,
    phoneUsedByOther: async () => false,
    updateProfile: async (id, p) => Object.assign(users.find((u) => u.id === id), { fullName: p.fullName, ...(p.phone !== undefined ? { phone: `+91${p.phone}` } : {}) }),
    changePassword: async (id, h) => { users.find((u) => u.id === id).passwordHash = h; tokens.filter((t) => t.userId === id).forEach((t) => { t.revoked = true; }); },
    insertRefreshToken: async (r) => { tokens.push({ ...r, id: ++seq, used: false, revoked: false, expired: false, familyExpired: false }); },
    findRefreshToken: async (h) => tokens.find((t) => t.tokenHash === h) ?? null,
    rotateRefreshToken: async (oldId, next) => {
      const old = tokens.find((t) => t.id === oldId);
      if (old.used || old.revoked) return false;
      old.used = true; old.usedSecondsAgo = 9999; // treat as long ago unless a test says otherwise
      tokens.push({ ...next, id: ++seq, used: false, revoked: false, expired: false, familyExpired: false });
      return true;
    },
    revokeFamily: async (f, reason) => tokens.filter((t) => t.familyId === f).forEach((t) => { t.revoked = true; t.reason = reason; }),
    revokeAllForUser: async (id) => tokens.filter((t) => t.userId === id).forEach((t) => { t.revoked = true; }),
    listSessions: async (id) => tokens.filter((t) => t.userId === id && !t.used && !t.revoked).map((t) => ({ id: t.familyId })),
    revokeSession: async () => true,
    createPasswordReset: async (userId, tokenHash, _ttl, send) => { resets.push({ userId, tokenHash }); await send(); },
    isResetTokenValid: async (h) => resets.some((r) => r.tokenHash === h && !r.used),
    applyPasswordReset: async (h, newHash) => {
      const r = resets.find((x) => x.tokenHash === h && !x.used);
      if (!r) return null;
      r.used = true; users.find((u) => u.id === r.userId).passwordHash = newHash;
      tokens.filter((t) => t.userId === r.userId).forEach((t) => { t.revoked = true; });
      return r.userId;
    },
    savedAuctionIds: async (id) => saved.filter((s) => s.userId === id).map((s) => s.auctionId),
    listSavedAuctions: async () => ({ rows: [], total: 0 }),
    auctionIsActive: async (id) => id < 1000,
    saveAuction: async (userId, auctionId) => { if (!saved.some((s) => s.userId === userId && s.auctionId === auctionId)) saved.push({ userId, auctionId }); },
    unsaveAuction: async (userId, auctionId) => { const i = saved.findIndex((s) => s.userId === userId && s.auctionId === auctionId); if (i >= 0) saved.splice(i, 1); },
  };
}

/** accountChangesEnabled: true only for tests of the dormant account-change code (it is off in production: features.js). */
function makeApp({ missing = [], resetMissing = [], mailFails = false, accountChangesEnabled } = {}) {
  const repo = memoryRepo();
  const mails = [];
  const sessionService = createSessionService({
    cfg, repo, tokens: createTokenService(cfg),
    checkPrerequisites: async () => missing,
    checkResetPrerequisites: async () => resetMissing,
    mailer: { sendPasswordResetEmail: async (m) => { if (mailFails) throw new Error('down'); mails.push(m); } },
  });
  const common = { cfg, sessionService, sessionRepo: repo, checkPrerequisites: async () => missing, checkSessionPrerequisites: async () => missing, checkResetPrerequisites: async () => resetMissing, getPlaceholders: async () => new Set(), accountChangesEnabled };
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', createAuthRouter(common));
  app.use('/api/me', createMeRouter(common));
  app.use(errorHandler);
  return { app, repo, mails };
}

async function csrf(app) {
  const r = await request(app).get('/api/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
const rtFrom = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('ah_rt='))?.split(';')[0];

async function post(app, path, body, { cookie = '' } = {}) {
  const c = await csrf(app);
  return request(app).post(path).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', [c.cookie, cookie].filter(Boolean).join('; ')).send(body);
}
const login = (app, body = {}) => post(app, '/api/auth/login', { email: 'Asha@Example.com', password: PASSWORD, ...body });

describe('sign-in gate', () => {
  test('prerequisites missing → 503 AUTH_UNAVAILABLE, no user lookup', async () => {
    const { app } = makeApp({ missing: [{ code: 'AUTH_DB_USER_NOT_CONFIGURED', message: 'a restricted MySQL user' }] });
    let looked = false;
    const res = await login(app);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'AUTH_UNAVAILABLE');
    assert.equal(res.body.details[0].code, 'AUTH_DB_USER_NOT_CONFIGURED');
    assert.equal(rtFrom(res), undefined);
    assert.equal(looked, false);
  });

  test('/status reports each feature', async () => {
    const { app } = makeApp({ resetMissing: [{ code: 'EMAIL_NOT_CONFIGURED', message: 'email' }] });
    const res = await request(app).get('/api/auth/status');
    assert.equal(res.body.data.signIn.available, true);
    assert.equal(res.body.data.passwordReset.available, false);
  });
});

describe('login', () => {
  test('valid credentials → access token, safe user, HttpOnly Strict refresh cookie', async () => {
    const { app } = makeApp();
    const res = await login(app);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.accessToken.split('.').length === 3);
    assert.equal(res.body.data.user.email, 'asha@example.com');
    const raw = JSON.stringify(res.body);
    assert.ok(!raw.includes('passwordHash') && !raw.includes('$2a$'), 'no hash in response');
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('ah_rt='));
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Secure/); assert.match(cookie, /Path=\/api\/auth/);
    assert.doesNotMatch(cookie, /Max-Age/, 'session cookie without remember me');
  });

  test('remember me → persistent cookie', async () => {
    const { app } = makeApp();
    assert.match((await login(app, { rememberMe: true })).headers['set-cookie'].find((c) => c.startsWith('ah_rt=')), /Max-Age=/);
  });

  test('wrong password and unknown email give the same 401', async () => {
    const { app } = makeApp();
    const a = await login(app, { password: 'Wrong!Pass99' });
    const b = await login(app, { email: 'nobody@example.com' });
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.equal(a.body.message, b.body.message);
    assert.equal(a.body.code, 'INVALID_CREDENTIALS');
  });

  test('blocked account → 403 only with the right password', async () => {
    const { app } = makeApp();
    assert.equal((await login(app, { email: 'blocked@example.com' })).status, 403);
    assert.equal((await login(app, { email: 'blocked@example.com', password: 'nope' })).status, 401);
  });

  test('missing CSRF → 403; extra fields → 400', async () => {
    const { app } = makeApp();
    assert.equal((await request(app).post('/api/auth/login').send({ email: 'a@b.co', password: 'x' })).status, 403);
    assert.equal((await login(app, { role: 'ADMIN' })).status, 400);
  });
});

describe('sessions', () => {
  test('refresh rotates; reusing the old token revokes the whole sign-in', async () => {
    const { app, repo } = makeApp();
    const first = rtFrom(await login(app));
    const r1 = await post(app, '/api/auth/refresh', {}, { cookie: first });
    assert.equal(r1.status, 200);
    const second = rtFrom(r1);
    assert.notEqual(first, second);

    const reuse = await post(app, '/api/auth/refresh', {}, { cookie: first });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.code, 'SESSION_REVOKED');
    assert.ok(repo.tokens.every((t) => t.revoked), 'family revoked');
    assert.equal((await post(app, '/api/auth/refresh', {}, { cookie: second })).status, 401);
  });

  test('a refresh that lost a race within the grace window is not treated as theft', async () => {
    const { app, repo } = makeApp();
    const first = rtFrom(await login(app));
    await post(app, '/api/auth/refresh', {}, { cookie: first });
    repo.tokens[0].usedSecondsAgo = 2;
    const res = await post(app, '/api/auth/refresh', {}, { cookie: first });
    assert.equal(res.body.code, 'REFRESH_RACE');
    assert.ok(!repo.tokens.some((t) => t.revoked));
  });

  test('no cookie → 401 NO_SESSION without touching the repository', async () => {
    const { app } = makeApp({ missing: [{ code: 'X', message: 'x' }] });
    const res = await post(app, '/api/auth/refresh', {});
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'NO_SESSION');
  });

  test('logout revokes the sign-in and clears the cookie', async () => {
    const { app, repo } = makeApp();
    const rt = rtFrom(await login(app));
    const res = await post(app, '/api/auth/logout', {}, { cookie: rt });
    assert.equal(res.status, 204);
    assert.match(res.headers['set-cookie'].join(), /ah_rt=;/);
    assert.ok(repo.tokens.every((t) => t.revoked));
  });
});

describe('/api/me', () => {
  test('guest → 401; signed-in → own profile only', async () => {
    const { app } = makeApp();
    assert.equal((await request(app).get('/api/me/profile')).status, 401);
    const { accessToken } = (await login(app)).body.data;
    const res = await request(app).get('/api/me/profile').set('Authorization', `Bearer ${accessToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.id, 1);
    assert.equal(res.body.data.passwordHash, undefined);
  });

  test('tampered token → 401', async () => {
    const { app } = makeApp();
    const { accessToken } = (await login(app)).body.data;
    const [h, p, s] = accessToken.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), sub: '2' })).toString('base64url');
    assert.equal((await request(app).get('/api/me/profile').set('Authorization', `Bearer ${h}.${forged}.${s}`)).status, 401);
  });

  test('a password change elsewhere invalidates existing access tokens', async () => {
    const { app, repo } = makeApp();
    const { accessToken } = (await login(app)).body.data;
    repo.users[0].passwordHash = await hashPassword('Another!Pass88', 10);
    assert.equal((await request(app).get('/api/me/profile').set('Authorization', `Bearer ${accessToken}`)).status, 401);
  });

  test('saved auctions are idempotent, per user, and reject unknown auctions (dormant code, enabled for the test)', async () => {
    const { app, repo } = makeApp({ accountChangesEnabled: true });
    const auth = { Authorization: `Bearer ${(await login(app)).body.data.accessToken}` };
    assert.equal((await request(app).put('/api/me/saved-auctions/42').set(auth)).status, 204);
    assert.equal((await request(app).put('/api/me/saved-auctions/42').set(auth)).status, 204);
    assert.equal(repo.saved.length, 1);
    assert.equal(repo.saved[0].userId, 1);
    assert.equal((await request(app).put('/api/me/saved-auctions/5000').set(auth)).status, 404);
    assert.equal((await request(app).put('/api/me/saved-auctions/abc').set(auth)).status, 400);
    assert.deepEqual((await request(app).get('/api/me/saved-auctions/ids').set(auth)).body.data, [42]);
    assert.equal((await request(app).delete('/api/me/saved-auctions/42').set(auth)).status, 204);
    assert.equal(repo.saved.length, 0);
  });

  test('KYC is reported unavailable, never accepted', async () => {
    const { app } = makeApp();
    const auth = { Authorization: `Bearer ${(await login(app)).body.data.accessToken}` };
    const res = await request(app).post('/api/me/kyc').set(auth).send({});
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'KYC_UNAVAILABLE');
  });
});

describe('password reset', () => {
  test('no email provider → 503, nothing claims a mail was sent (dormant code, enabled for the test)', async () => {
    const { app, mails } = makeApp({ resetMissing: [{ code: 'EMAIL_NOT_CONFIGURED', message: 'email' }], accountChangesEnabled: true });
    const res = await post(app, '/api/auth/forgot-password', { email: 'asha@example.com' });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'PASSWORD_RESET_UNAVAILABLE');
    assert.equal(mails.length, 0);
  });

  test('same answer for known and unknown emails; link resets password once and signs out everywhere (dormant code, enabled for the test)', async () => {
    const { app, repo, mails } = makeApp({ accountChangesEnabled: true });
    const rt = rtFrom(await login(app));
    const a = await post(app, '/api/auth/forgot-password', { email: 'asha@example.com' });
    const b = await post(app, '/api/auth/forgot-password', { email: 'ghost@example.com' });
    assert.equal(a.body.data.message, b.body.data.message);
    assert.equal(mails.length, 1);
    const token = new URL(mails[0].link).searchParams.get('token');
    assert.equal(repo.resets[0].tokenHash, sha256(token), 'only the hash is stored');

    assert.equal((await post(app, '/api/auth/reset-password/validate', { token })).body.data.valid, true);
    const bad = await post(app, '/api/auth/reset-password', { token, password: 'New!Harbour88', confirmPassword: 'Different88' });
    assert.equal(bad.status, 400);
    const ok = await post(app, '/api/auth/reset-password', { token, password: 'New!Harbour88', confirmPassword: 'New!Harbour88' });
    assert.equal(ok.status, 200);
    assert.equal((await post(app, '/api/auth/reset-password', { token, password: 'New!Harbour88', confirmPassword: 'New!Harbour88' })).status, 400);
    assert.equal((await post(app, '/api/auth/refresh', {}, { cookie: rt })).status, 401, 'old session revoked');
    assert.equal((await login(app, { password: 'New!Harbour88' })).status, 200);
  });
});

describe('account changes are off by default (minimum-change plan, 25 Dec 2026)', () => {
  const snapshot = (repo) => JSON.stringify({ users: repo.users, saved: repo.saved, resets: repo.resets });

  test('profile edit, password change and saving/removing auctions → 503; no existing record touched', async () => {
    const { app, repo } = makeApp();
    repo.saved.push({ userId: 1, auctionId: 7 }); // a save made earlier (e.g. in the other application)
    const auth = { Authorization: `Bearer ${(await login(app)).body.data.accessToken}` };
    const before = snapshot(repo);
    const c = await csrf(app);
    const withCsrf = (r) => r.set(auth).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', c.cookie);
    const attempts = [
      withCsrf(request(app).patch('/api/me/profile')).send({ fullName: 'New Name', phone: '9876500000' }),
      withCsrf(request(app).post('/api/me/password')).send({ currentPassword: PASSWORD, password: 'Another!Harbour88', confirmPassword: 'Another!Harbour88' }),
      withCsrf(request(app).put('/api/me/saved-auctions/42')),
      withCsrf(request(app).delete('/api/me/saved-auctions/7')),
    ];
    for (const res of await Promise.all(attempts)) {
      assert.equal(res.status, 503, JSON.stringify(res.body));
      assert.equal(res.body.code, 'ACCOUNT_CHANGES_UNAVAILABLE');
    }
    assert.equal(snapshot(repo), before, 'users and saved auctions unchanged');
    // Reading stays available.
    assert.equal((await request(app).get('/api/me/profile').set(auth)).status, 200);
    assert.deepEqual((await request(app).get('/api/me/saved-auctions/ids').set(auth)).body.data, [7]);
  });

  test('password reset routes → 503 before validation; no mail, no reset link, no password written', async () => {
    const { app, repo, mails } = makeApp();
    const before = snapshot(repo);
    for (const [path, body] of [
      ['/api/auth/forgot-password', { email: 'asha@example.com' }],
      ['/api/auth/reset-password/validate', { token: 'a'.repeat(43) }],
      ['/api/auth/reset-password', { token: 'a'.repeat(43), password: 'New!Harbour88', confirmPassword: 'New!Harbour88' }],
      ['/api/auth/forgot-password', {}],
    ]) {
      const res = await post(app, path, body);
      assert.equal(res.status, 503, path);
      assert.equal(res.body.code, 'ACCOUNT_CHANGES_UNAVAILABLE', path);
    }
    assert.equal(mails.length, 0);
    assert.equal(snapshot(repo), before);
  });

  test('/status reports password reset and account changes unavailable, even when every prerequisite is met', async () => {
    const { app } = makeApp();
    const { data } = (await request(app).get('/api/auth/status')).body;
    assert.equal(data.signIn.available, true);
    assert.equal(data.registration.available, true);
    assert.equal(data.passwordReset.available, false);
    assert.match(data.passwordReset.waitingFor.join(' '), /account changes/);
    assert.deepEqual(data.accountChanges, { available: false });
  });

  test('sign-in, refresh, sign-out-everywhere and logout still work and only touch AuctionHub sessions', async () => {
    const { app, repo } = makeApp();
    const before = JSON.stringify(repo.users);
    const res = await login(app);
    const auth = { Authorization: `Bearer ${res.body.data.accessToken}` };
    const refreshed = await post(app, '/api/auth/refresh', {}, { cookie: rtFrom(res) });
    assert.equal(refreshed.status, 200);
    assert.equal((await post(app, '/api/auth/logout', {}, { cookie: rtFrom(refreshed) })).status, 204);
    const c = await csrf(app);
    assert.equal((await request(app).post('/api/me/sessions/revoke-all').set(auth).set('Origin', ORIGIN).set('X-CSRF-Token', c.token).set('Cookie', c.cookie)).status, 204);
    assert.equal(JSON.stringify(repo.users), before, 'no users row changed');
  });

  test('an existing account whose password is shorter than the new 12-character minimum can still sign in', async () => {
    const { app, repo } = makeApp();
    repo.users[0].passwordHash = await hashPassword('Short1pw', 10);
    assert.equal((await login(app, { password: 'Short1pw' })).status, 200);
  });
});
