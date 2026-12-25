// End-to-end flow with an in-memory "users" table shared by registration and sign-in:
// register (email-free) → log in → GET /api/auctions/:id/full → refresh → log out.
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
const FULL = { id: 3202, propertyId: 'P1', title: 'Flat', description: 'Long text', location: 'Plot 16', gallery: [], documents: [] };

function memoryDb() {
  const users = []; const tokens = []; let seq = 0;
  const accounts = {
    emailExists: async (email) => users.some((u) => u.email === email),
    createAccount: async ({ fullName, email, passwordHash }) => {
      const u = { id: users.length + 1, email, passwordHash, fullName, phone: null, role: 'USER', accountType: 'FREE', blocked: false, locked: false, emailVerified: false };
      users.push(u);
      return u.id;
    },
  };
  const sessionRepo = {
    findUserByEmail: async (e) => users.find((u) => u.email === e) ?? null,
    findUserById: async (id) => users.find((u) => u.id === id) ?? null,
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
  return { users, tokens, accounts, sessionRepo };
}

function makeApp(db) {
  const ready = async () => [];
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', createAuthRouter({
    cfg, accounts: db.accounts, sessionRepo: db.sessionRepo,
    checkPrerequisites: ready, checkSessionPrerequisites: ready, checkResetPrerequisites: ready,
  }));
  const sessions = createSessionService({ cfg, repo: db.sessionRepo, tokens: createTokenService(cfg), checkPrerequisites: ready, checkResetPrerequisites: ready });
  app.use('/api/auctions', createAuctionRouter({
    getAuction: async (id) => (id === '3202' ? FULL : null),
    isGateActive: async () => true,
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

  // 1. Register with exactly the four fields.
  const reg = await post(app, '/api/auth/register', { fullName: 'Meera Iyer', email: 'Meera.Iyer@Example.com', password: 'Coral-Reef-42', confirmPassword: 'Coral-Reef-42' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.deepEqual(reg.body.data, { message: 'Account created. You can now log in.', nextStep: 'LOGIN', email: 'meera.iyer@example.com' });
  assert.equal(db.users.length, 1);
  assert.match(db.users[0].passwordHash, /^\$2a\$10\$/);
  assert.equal(db.users[0].emailVerified, false, 'email ownership not proven');
  assert.equal(db.tokens.length, 0, 'registration does not create a session');

  // 2. Same email again → 409.
  const dup = await post(app, '/api/auth/register', { fullName: 'Other Person', email: 'meera.iyer@example.com', password: 'Second-Coast-9', confirmPassword: 'Second-Coast-9' });
  assert.equal(dup.status, 409);
  assert.equal(db.users.length, 1);

  // 3. Protected details are refused before login.
  assert.equal((await request(app).get('/api/auctions/3202/full')).status, 401);
  const preview = await request(app).get('/api/auctions/3202');
  assert.equal(preview.body.data.access, 'preview');
  assert.equal('location' in preview.body.data, false);

  // 4. Wrong password → 401; right password → access token + HttpOnly refresh cookie.
  assert.equal((await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'wrong-pass-1' })).status, 401);
  const login = await post(app, '/api/auth/login', { email: 'meera.iyer@example.com', password: 'Coral-Reef-42' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const { accessToken, user } = login.body.data;
  assert.equal(user.email, 'meera.iyer@example.com');
  assert.equal(user.emailVerified, false);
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
