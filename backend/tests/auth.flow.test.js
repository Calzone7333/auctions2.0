// End-to-end flow with an in-memory "users" table shared by registration and sign-in:
// register (captcha, no email) → log in at once → optional email verification → GET /api/auctions/:id/full → refresh → log out.
// Real routers, validation, CSRF, bcrypt and JWTs; no database connection is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAuthRouter } from '../src/auth/auth.routes.js';
import { createAuctionRouter } from '../src/routes/auction.routes.js';
import { createSessionService } from '../src/auth/session.service.js';
import { createTokenService } from '../src/auth/token.service.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const cfg = readAuthConfig({ NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, BCRYPT_COST: '10', JWT_ACCESS_SECRET: 's'.repeat(48) });
const CAPTCHA = { captchaId: '4f3c0d6e-8b9a-4c1d-9e2f-0a1b2c3d4e5f', captchaAnswer: 'GOOD' };
const FULL = { id: 3202, propertyId: 'P1', title: 'Flat', description: 'Long text', location: 'Plot 16', gallery: [], documents: [] };

function memoryDb() {
  const users = []; const tokens = []; let seq = 0;
  const accounts = {
    emailExists: async (email) => users.some((u) => u.email === email),
    createAccount: async ({ fullName, email, passwordHash }) => {
      const u = { id: users.length + 1, email, passwordHash, fullName, phone: null, role: 'USER', accountType: 'FREE', blocked: false, locked: false, lockTimeSet: false, failedAttempt: 0, emailVerified: false, code: null, registeredHere: true, codeSentAt: Date.now() };
      users.push(u);
      return u.id;
    },
    findVerification: async (email) => { const u = users.find((x) => x.email === email); return u ? { id: u.id, fullName: u.fullName, emailVerified: u.emailVerified, code: u.code } : null; },
    markEmailVerified: async (id, code) => { const u = users.find((x) => x.id === id); if (u.code !== code) return false; Object.assign(u, { emailVerified: true, code: null }); return true; },
    findPendingRegistration: async (email, cooldown) => { const u = users.find((x) => x.email === email && x.registeredHere && !x.emailVerified); return u ? { id: u.id, fullName: u.fullName, coolingDown: Date.now() - u.codeSentAt < cooldown * 1000 } : null; },
    replaceVerificationCode: async (id, code) => { const u = users.find((x) => x.id === id); if (u.emailVerified) return false; Object.assign(u, { code, codeSentAt: Date.now() }); return true; },
  };
  const sessionRepo = {
    findUserByEmail: async (e) => users.find((u) => u.email === e) ?? null,
    findUserById: async (id) => users.find((u) => u.id === id) ?? null,
    recordFailedLogin: async (id) => { const u = users.find((x) => x.id === id); u.failedAttempt += 1; return { attempts: u.failedAttempt, locked: false }; },
    clearFailedLogins: async (id) => { users.find((x) => x.id === id).failedAttempt = 0; },
    insertRefreshToken: async (r) => { tokens.push({ ...r, id: ++seq, used: false, revoked: false, expired: false, familyExpired: false }); },
    findRefreshToken: async (h) => tokens.find((t) => t.tokenHash === h) ?? null,
    rotateRefreshToken: async (oldId, next) => {
      const old = tokens.find((t) => t.id === oldId);
      if (old.used || old.revoked) return false;
      old.used = true; old.usedSecondsAgo = 9999;
      tokens.push({ ...next, id: ++seq, used: false, revoked: false, expired: false, familyExpired: false });
      return true;
    },
    revokeFamily: async (f) => tokens.filter((t) => t.familyId === f).forEach((t) => { t.revoked = true; }),
  };
  return { users, tokens, accounts, sessionRepo, mails: [] };
}

function makeApp(db) {
  const ready = async () => [];
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', createAuthRouter({
    cfg, accounts: db.accounts, sessionRepo: db.sessionRepo,
    captcha: { create: () => ({}), verify: (_id, a) => a === 'GOOD' },
    verificationMailer: { sendVerificationEmail: async (m) => { db.mails.push(m); } },
    checkPrerequisites: ready, checkVerificationPrerequisites: ready, checkSessionPrerequisites: ready, checkResetPrerequisites: ready,
  }));
  const sessions = createSessionService({ cfg, repo: db.sessionRepo, tokens: createTokenService(cfg), checkPrerequisites: ready, checkResetPrerequisites: ready });
  app.use('/api/auctions', createAuctionRouter({
    getAuction: async (id) => (id === '3202' ? FULL : null),
    isGateActive: async () => true,
    premiumRequired: false, // the login gate on its own; Premium is covered in auction.details.test.js
    sessionService: sessions,
  }));
  app.use(errorHandler);
  return app;
}

async function csrf(app) {
  const r = await request(app).get('/api/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
const post = async (app, path, body, extraCookie) => {
  const { token, cookie } = await csrf(app);
  return request(app).post(path).set('Origin', ORIGIN).set('Cookie', [cookie, extraCookie].filter(Boolean).join('; ')).set('X-CSRF-Token', token).send(body);
};

test('register → login → protected details → refresh → logout', async () => {
  const db = memoryDb();
  const app = makeApp(db);

  // 1. Register: the four fields and the captcha; nothing is emailed.
  const reg = await post(app, '/api/auth/register', { fullName: 'Meera Iyer', email: 'Meera.Iyer@Example.com', password: 'Coral-Reef-42', confirmPassword: 'Coral-Reef-42', ...CAPTCHA });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal(reg.body.data.nextStep, 'LOGIN'); assert.equal(reg.body.data.email, 'meera.iyer@example.com');
  assert.equal(db.users.length, 1);
  assert.match(db.users[0].passwordHash, /^\$2a\$10\$/);
  assert.equal(db.users[0].emailVerified, false, 'stored honestly as not verified');
  assert.equal(db.tokens.length, 0, 'registration does not create a session');
  assert.equal(db.mails.length, 0, 'registration sends no email');

  // 1a. Unverified, straight after registering: the right password signs in (verification is optional).
  assert.equal((await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'wrong-pass-1', ...CAPTCHA })).status, 401);
  const early = await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'Coral-Reef-42', ...CAPTCHA });
  assert.equal(early.status, 200, JSON.stringify(early.body));
  assert.equal(early.body.data.user.emailVerified, false);
  assert.equal(db.tokens.length, 1);

  // 1a'. Optional code: within the first minute nothing is sent (same answer); later, each request replaces the code.
  const tooSoon = await post(app, '/api/auth/resend-verification', { email: 'meera.iyer@example.com', ...CAPTCHA });
  assert.equal(tooSoon.status, 200); assert.equal(db.mails.length, 0);
  assert.equal((await post(app, '/api/auth/resend-verification', { email: 'meera.iyer@example.com', captchaId: CAPTCHA.captchaId, captchaAnswer: 'BAD' })).body.code, 'CAPTCHA_INVALID');
  db.users[0].codeSentAt -= 61_000;
  assert.equal((await post(app, '/api/auth/resend-verification', { email: 'meera.iyer@example.com', ...CAPTCHA })).status, 200);
  assert.equal(db.mails.length, 1);
  const firstCode = db.mails[0].code;
  db.users[0].codeSentAt -= 61_000;
  const resent = await post(app, '/api/auth/resend-verification', { email: 'meera.iyer@example.com', ...CAPTCHA });
  assert.equal(resent.status, 200); assert.equal(resent.body.data.message, tooSoon.body.data.message, 'same answer either way');
  assert.equal(db.mails.length, 2); assert.equal(db.mails[1].code, db.users[0].code);
  // Unknown email: same answer, nothing sent.
  const unknown = await post(app, '/api/auth/resend-verification', { email: 'nobody@example.com', ...CAPTCHA });
  assert.equal(unknown.status, 200); assert.equal(unknown.body.data.message, resent.body.data.message); assert.equal(db.mails.length, 2);
  if (firstCode !== db.mails[1].code) {
    assert.equal((await post(app, '/api/auth/verify-email', { email: 'meera.iyer@example.com', code: firstCode })).status, 400, 'old code replaced');
  }

  // 1b. Wrong code refused; the emailed code verifies the address.
  assert.equal((await post(app, '/api/auth/verify-email', { email: 'meera.iyer@example.com', code: db.mails[1].code === '000000' ? '000001' : '000000' })).status, 400);
  const ver = await post(app, '/api/auth/verify-email', { email: 'meera.iyer@example.com', code: db.mails[1].code });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.equal(db.users[0].emailVerified, true); assert.equal(db.users[0].code, null);

  // 2. Same email again → 409.
  const dup = await post(app, '/api/auth/register', { fullName: 'Other Person', email: 'meera.iyer@example.com', password: 'Second-Coast-9', confirmPassword: 'Second-Coast-9', ...CAPTCHA });
  assert.equal(dup.status, 409);
  assert.equal(db.users.length, 1);

  // 3. Protected details are refused before login.
  assert.equal((await request(app).get('/api/auctions/3202/full')).status, 401);
  const preview = await request(app).get('/api/auctions/3202');
  assert.equal(preview.body.data.access, 'preview');
  assert.equal('location' in preview.body.data, false);

  // After verifying, a resend sends nothing.
  assert.equal((await post(app, '/api/auth/resend-verification', { email: 'meera.iyer@example.com', ...CAPTCHA })).status, 200);
  assert.equal(db.mails.length, 2);

  // 4. Wrong password → 401; right password → access token + HttpOnly refresh cookie.
  assert.equal((await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'wrong-pass-1', ...CAPTCHA })).status, 401);
  const login = await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'Coral-Reef-42', ...CAPTCHA });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const { accessToken, user } = login.body.data;
  assert.equal(user.email, 'meera.iyer@example.com');
  assert.equal(user.emailVerified, true);
  const rt = login.headers['set-cookie'].find((c) => c.startsWith('ah_rt='));
  assert.match(rt, /HttpOnly/); assert.match(rt, /SameSite=Strict/); assert.match(rt, /Path=\/api\/auth/);

  // 5. Full details with the token.
  const full = await request(app).get('/api/auctions/3202/full').set('Authorization', `Bearer ${accessToken}`);
  assert.equal(full.status, 200);
  assert.equal(full.body.data.location, 'Plot 16');
  assert.equal(full.headers['cache-control'], 'private, no-store');

  // 6. Refresh rotates; the old refresh token can't be reused.
  const rtValue = rt.split(';')[0];
  const refreshed = await post(app, '/api/auth/refresh', {}, rtValue);
  assert.equal(refreshed.status, 200);
  const reuse = await post(app, '/api/auth/refresh', {}, rtValue);
  assert.equal(reuse.status, 401);

  // 7. Logout clears the cookie.
  const out = await post(app, '/api/auth/logout', {}, refreshed.headers['set-cookie'].find((c) => c.startsWith('ah_rt=')).split(';')[0]);
  assert.equal(out.status, 204);
  assert.match(out.headers['set-cookie'].join(';'), /ah_rt=;/);
});
