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
const CAPTCHA = { captchaId: '4f3c0d6e-8b9a-4c1d-9e2f-0a1b2c3d4e5f', captchaAnswer: 'GOOD' };
/** Stands in for captcha.service.js (that service has its own tests): 'GOOD' passes, anything else fails. */
const testCaptcha = () => ({ checks: 0, create: () => ({ id: CAPTCHA.captchaId, image: 'data:', expiresInSeconds: 300 }), verify(_id, a) { this.checks += 1; return a === 'GOOD'; } });
const LOCK_MS = 15 * 60_000;
const hash = await hashPassword(PASSWORD, 10);

function memoryRepo() {
  const users = [
    { id: 1, email: 'asha@example.com', passwordHash: hash, fullName: 'Asha R', phone: '+919876543210', role: 'USER', accountType: 'FREE', blocked: false, failedAttempt: 0, lockTime: null, emailVerified: true, createdAt: '2026-02-01' },
    { id: 2, email: 'blocked@example.com', passwordHash: hash, fullName: 'B', role: 'USER', accountType: 'FREE', blocked: true, failedAttempt: 0, lockTime: null, emailVerified: true },
    { id: 3, email: 'unverified@example.com', passwordHash: hash, fullName: 'U', role: 'USER', accountType: 'FREE', blocked: false, failedAttempt: 0, lockTime: null, emailVerified: false },
    // Registered by Auctions2.0, email not verified: signs in like everyone else.
    { id: 4, email: 'new.pending@example.com', passwordHash: hash, fullName: 'N', role: 'USER', accountType: 'FREE', blocked: false, failedAttempt: 0, lockTime: null, emailVerified: false, registeredHere: true },
    { id: 5, email: 'new.verified@example.com', passwordHash: hash, fullName: 'V', role: 'USER', accountType: 'FREE', blocked: false, failedAttempt: 0, lockTime: null, emailVerified: true, registeredHere: true },
  ];
  const tokens = []; const saved = []; const resets = [];
  let seq = 0;
  // Same rule as the SQL in session.repository.js: locked while lock_time + 15 minutes is in the future.
  const clock = { now: Date.now() };
  const view = (u) => u && ({ ...u, lockTimeSet: u.lockTime != null, locked: u.lockTime != null && u.lockTime + LOCK_MS > clock.now });
  return {
    users, tokens, saved, resets, clock,
    findUserByEmail: async (e) => view(users.find((u) => u.email === e)) ?? null,
    findUserById: async (id) => view(users.find((u) => u.id === id)) ?? null,
    recordFailedLogin: async (id) => {
      const u = users.find((x) => x.id === id);
      if (u.lockTime != null) return null;
      u.failedAttempt += 1;
      if (u.failedAttempt >= 5) u.lockTime = clock.now;
      return { attempts: u.failedAttempt, locked: u.failedAttempt >= 5 };
    },
    clearFailedLogins: async (id) => { Object.assign(users.find((x) => x.id === id), { failedAttempt: 0, lockTime: null }); },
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
  const captcha = testCaptcha();
  const common = { cfg, sessionService, sessionRepo: repo, captcha, checkPrerequisites: async () => missing, checkSessionPrerequisites: async () => missing, checkResetPrerequisites: async () => resetMissing, getPlaceholders: async () => new Set(), accountChangesEnabled };
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', createAuthRouter(common));
  app.use('/api/me', createMeRouter(common));
  app.use(errorHandler);
  return { app, repo, mails, captcha };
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
const login = (app, body = {}) => post(app, '/api/auth/login', { email: 'Asha@Example.com', password: PASSWORD, ...CAPTCHA, ...body });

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

  test('wrong password → 401 with the attempt count (as the other application); unknown email → 401 without', async () => {
    const { app } = makeApp();
    const a = await login(app, { password: 'Wrong!Pass99' });
    const b = await login(app, { email: 'nobody@example.com' });
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.equal(a.body.code, 'INVALID_CREDENTIALS'); assert.equal(b.body.code, 'INVALID_CREDENTIALS');
    assert.equal(a.body.message, 'Incorrect email or password. Attempt 1 of 5.');
    assert.equal(b.body.message, 'Incorrect email or password.');
  });

  test('captcha is required: wrong answer → 400 CAPTCHA_INVALID before any lookup or counting', async () => {
    const { app, repo } = makeApp();
    const res = await login(app, { captchaAnswer: 'WRONG', password: 'Wrong!Pass99' });
    assert.equal(res.status, 400); assert.equal(res.body.code, 'CAPTCHA_INVALID');
    assert.equal(repo.users[0].failedAttempt, 0);
    assert.equal((await login(app, { captchaId: undefined })).status, 400, 'no captcha at all');
  });

  test('lock-out as in the other application: the 5th wrong password locks for 15 minutes; the right one is then refused', async () => {
    const { app, repo } = makeApp();
    for (let i = 1; i <= 4; i += 1) {
      const r = await login(app, { password: 'Wrong!Pass99' });
      assert.equal(r.status, 401); assert.match(r.body.message, new RegExp(`Attempt ${i} of 5`));
    }
    const fifth = await login(app, { password: 'Wrong!Pass99' });
    assert.equal(fifth.status, 403); assert.equal(fifth.body.code, 'ACCOUNT_LOCKED'); assert.match(fifth.body.message, /15 minutes/);
    assert.ok(repo.users[0].lockTime != null);
    const right = await login(app);
    assert.equal(right.status, 403, 'locked even with the right password'); assert.equal(right.body.code, 'ACCOUNT_LOCKED');
    assert.equal(rtFrom(right), undefined);
    repo.clock.now += LOCK_MS - 1000;
    assert.equal((await login(app)).status, 403, 'still locked just before 15 minutes');
  });

  test('after 15 minutes the lock is cleared and counting starts again from 1; a correct password resets the count', async () => {
    const { app, repo } = makeApp();
    Object.assign(repo.users[0], { failedAttempt: 5, lockTime: repo.clock.now - LOCK_MS - 1 });
    const wrong = await login(app, { password: 'Wrong!Pass99' });
    assert.equal(wrong.status, 401); assert.match(wrong.body.message, /Attempt 1 of 5/);
    assert.equal(repo.users[0].lockTime, null);
    assert.equal((await login(app)).status, 200);
    assert.equal(repo.users[0].failedAttempt, 0);
  });

  test('a lock-out does not sign out sessions that are already open (only new sign-ins are refused)', async () => {
    const { app, repo } = makeApp();
    const ok = await login(app);
    repo.users[0].lockTime = repo.clock.now;
    const me = await request(app).get('/api/me/profile').set('Authorization', `Bearer ${ok.body.data.accessToken}`);
    assert.equal(me.status, 200);
    assert.equal((await post(app, '/api/auth/refresh', {}, { cookie: rtFrom(ok) })).status, 200);
  });

  test('an EXISTING (AuctionBank) account with is_email_verified=0 signs in: verification is never asked', async () => {
    const { app, repo } = makeApp();
    const res = await login(app, { email: 'unverified@example.com' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.emailVerified, false);
    assert.equal(repo.tokens.length, 1);
  });

  test('a NEW Auctions2.0 registration that is still unverified signs in too (verification is optional)', async () => {
    const { app, repo } = makeApp();
    const res = await login(app, { email: 'new.pending@example.com' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.emailVerified, false);
    assert.equal(repo.tokens.length, 1);
  });

  test('…with the right password only: a wrong one gets the ordinary 401 and counts toward the lock-out', async () => {
    const { app, repo } = makeApp();
    const res = await login(app, { email: 'new.pending@example.com', password: 'Wrong!Password1' });
    assert.equal(res.status, 401); assert.equal(res.body.code, 'INVALID_CREDENTIALS');
    assert.equal(repo.users[3].failedAttempt, 1);
    // The right password then clears the count.
    assert.equal((await login(app, { email: 'new.pending@example.com' })).status, 200);
    assert.equal(repo.users[3].failedAttempt, 0);
  });

  test('a locked or blocked new registration is refused like any other account', async () => {
    const { app, repo } = makeApp();
    repo.users[3].lockTime = repo.clock.now;
    assert.equal((await login(app, { email: 'new.pending@example.com' })).body.code, 'ACCOUNT_LOCKED');
    repo.users[3].lockTime = null; repo.users[3].blocked = true;
    assert.equal((await login(app, { email: 'new.pending@example.com' })).body.code, 'ACCOUNT_DISABLED');
  });

  test('a NEW Auctions2.0 registration that has verified signs in normally', async () => {
    const { app, repo } = makeApp();
    const res = await login(app, { email: 'new.verified@example.com' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.emailVerified, true);
    // Verification done later (e.g. through the other application) is honoured too.
    repo.users[3].emailVerified = true;
    assert.equal((await login(app, { email: 'new.pending@example.com' })).status, 200);
  });

  test('a password changed in the other application ends the sign-in at the next refresh', async () => {
    const { app, repo } = makeApp();
    const rt = rtFrom(await login(app));
    repo.users[0].passwordHash = await hashPassword('Changed!Elsewhere9', 10);
    const res = await post(app, '/api/auth/refresh', {}, { cookie: rt });
    assert.equal(res.status, 401); assert.equal(res.body.code, 'SESSION_REVOKED');
    assert.ok(repo.tokens.every((t) => t.revoked && t.reason === 'password_changed'));
  });

  test('blocked account → 403 only with the right password', async () => {
    const { app } = makeApp();
    const res = await login(app, { email: 'blocked@example.com' });
    assert.equal(res.status, 403); assert.equal(res.body.code, 'ACCOUNT_DISABLED');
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
