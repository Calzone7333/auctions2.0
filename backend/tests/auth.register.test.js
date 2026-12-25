// POST /api/auth/register (email-free: exactly fullName, email, password, confirmPassword): HTTP tests with mocked
// prerequisites and repository.
// No database connection is opened anywhere in this file.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createAuthRouter } from '../src/auth/auth.routes.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { SPRING_BCRYPT_RE } from '../src/auth/password.service.js';

const ORIGIN = 'http://localhost:5173';
const VALID = Object.freeze({
  fullName: '  Asha   Raman ', email: ' Asha.R@Example.COM',
  password: 'Harbour!Lights7', confirmPassword: 'Harbour!Lights7',
});

/** In-memory stand-ins that record every call. */
function makeMocks({ missing = [], emailTaken = false, dupOnInsert = false } = {}) {
  const calls = { prereq: 0, lookups: [], created: [] };
  return {
    calls,
    checkPrerequisites: async () => { calls.prereq++; return missing; },
    accounts: {
      emailExists: async (email) => { calls.lookups.push(email); return emailTaken; },
      createAccount: async (row) => {
        if (dupOnInsert) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        calls.created.push(row);
        return 99;
      },
    },
  };
}

function makeApp(mocks, cfgOverrides = {}) {
  const cfg = { ...readAuthConfig({ NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, BCRYPT_COST: '10' }), ...cfgOverrides };
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', createAuthRouter({ cfg, ...mocks }));
  app.use(errorHandler);
  return app;
}

/**
 * Gets a CSRF cookie + token like the browser does, then posts the body.
 * The cookie is Secure; browsers send it to http://localhost, but supertest's cookie jar won't
 * over plain http, so the Cookie header is set explicitly here.
 */
async function getCsrf(app) {
  const r = await request(app).get('/api/auth/csrf');
  return { token: r.body.data.csrfToken, cookie: r.headers['set-cookie'][0].split(';')[0] };
}
async function register(app, body, { origin = ORIGIN, csrf = true } = {}) {
  const req = request(app).post('/api/auth/register').set('Origin', origin);
  if (csrf) {
    const { token, cookie } = await getCsrf(app);
    req.set('Cookie', cookie).set('X-CSRF-Token', token);
  }
  return req.send(body);
}

// Capture console output: no password, hash or token may ever be logged.
const logged = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[level];
  console[level] = (...args) => { logged.push(args.map(String).join(' ')); if (process.env.SHOW_LOGS) orig(...args); };
}

describe('CSRF and origin', () => {
  test('GET /csrf sets a SameSite=Strict, Secure cookie and returns the token', async () => {
    const res = await request(makeApp(makeMocks())).get('/api/auth/csrf');
    assert.equal(res.status, 200);
    assert.match(res.body.data.csrfToken, /^[A-Za-z0-9_-]{43}$/);
    const cookie = res.headers['set-cookie'][0];
    assert.match(cookie, /^ah_csrf=/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Secure/);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('missing CSRF token → 403 CSRF_INVALID, nothing else runs', async () => {
    const m = makeMocks();
    const res = await register(makeApp(m), VALID, { csrf: false });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'CSRF_INVALID');
    assert.equal(m.calls.prereq, 0);
  });

  test('wrong CSRF token → 403', async () => {
    const app = makeApp(makeMocks());
    const { cookie } = await getCsrf(app);
    const res = await request(app).post('/api/auth/register').set('Origin', ORIGIN).set('Cookie', cookie)
      .set('X-CSRF-Token', 'x'.repeat(43)).send(VALID);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'CSRF_INVALID');
  });

  test('foreign Origin → 403 ORIGIN_NOT_ALLOWED', async () => {
    const res = await register(makeApp(makeMocks()), VALID, { origin: 'https://evil.example' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ORIGIN_NOT_ALLOWED');
  });
});

describe('validation (400, field-level details matching the frontend field names)', () => {
  const fieldsOf = (res) => res.body.details.map((d) => d.field);

  test('empty body → every required field reported; prerequisites never checked', async () => {
    const m = makeMocks();
    const res = await register(makeApp(m), {});
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    for (const f of ['fullName', 'email', 'password', 'confirmPassword']) assert.ok(fieldsOf(res).includes(f), f);
    assert.equal(res.body.details.length, 4, 'exactly the four registration fields');
    assert.equal(m.calls.prereq, 0);
  });

  const cases = [
    ['name too short', { fullName: 'A' }, 'fullName', /at least 2/],
    ['name 101 chars', { fullName: 'a'.repeat(101) }, 'fullName', /100 characters/],
    ['name with markup', { fullName: '<script>x</script>' }, 'fullName', /letters/],
    ['bad email', { email: 'not-an-email' }, 'email', /valid email/],
    ['email without TLD', { email: 'a@b' }, 'email', /valid email/],
    ['email as number type', { email: 12345 }, 'email', /text/],
    ['password 11 chars', { password: 'Abcdefgh123', confirmPassword: 'Abcdefgh123' }, 'password', /at least 12/],
    ['password 73 bytes', { password: `a1${'x'.repeat(71)}`, confirmPassword: `a1${'x'.repeat(71)}` }, 'password', /too long/],
    ['password without number', { password: 'Harbourlights', confirmPassword: 'Harbourlights' }, 'password', /number/],
    ['password without letter', { password: '123456789012', confirmPassword: '123456789012' }, 'password', /letter/],
    ['common password', { password: 'Password1234', confirmPassword: 'Password1234' }, 'password', /too common/],
    ['password contains name', { password: 'Raman2026!Kite', confirmPassword: 'Raman2026!Kite' }, 'password', /name or email/],
    ['confirmation mismatch', { confirmPassword: 'Harbour!Lights8' }, 'confirmPassword', /don't match/],
  ];
  for (const [name, patch, field, msg] of cases) {
    test(name, async () => {
      const m = makeMocks();
      const res = await register(makeApp(m), { ...VALID, ...patch });
      assert.equal(res.status, 400, JSON.stringify(res.body));
      const d = res.body.details.find((x) => x.field === field);
      assert.ok(d, `expected an error on ${field}: ${JSON.stringify(res.body.details)}`);
      assert.match(d.issue, msg);
      assert.equal(m.calls.created.length, 0);
    });
  }

  test('12-character password is accepted; 11 is refused (minimum, 25 Dec 2026)', async () => {
    const m = makeMocks();
    assert.equal((await register(makeApp(m), { ...VALID, password: 'Kite-Lake-42', confirmPassword: 'Kite-Lake-42' })).status, 201);
    assert.equal((await register(makeApp(m), { ...VALID, password: 'Kite-Lake-4', confirmPassword: 'Kite-Lake-4' })).status, 400);
  });

  test('72-byte password is accepted (boundary)', async () => {
    const pw = `a1${'x'.repeat(70)}`;
    const m = makeMocks();
    const res = await register(makeApp(m), { ...VALID, password: pw, confirmPassword: pw });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  for (const extra of [{ role: 'ADMIN' }, { isAdmin: true }, { phone: '9876543210' }, { acceptTerms: true }, { accountType: 'PREMIUM' }]) {
    const key = Object.keys(extra)[0];
    test(`unknown field "${key}" is rejected, not ignored`, async () => {
      const m = makeMocks();
      const res = await register(makeApp(m), { ...VALID, ...extra });
      assert.equal(res.status, 400);
      assert.match(JSON.stringify(res.body.details), new RegExp(`Unexpected field\\(s\\): ${key}`));
      assert.equal(m.calls.prereq, 0);
      assert.equal(m.calls.created.length, 0);
    });
  }

  test('malformed JSON → 400 INVALID_JSON', async () => {
    const app = makeApp(makeMocks());
    const { token, cookie } = await getCsrf(app);
    const res = await request(app).post('/api/auth/register').set('Origin', ORIGIN).set('Cookie', cookie).set('X-CSRF-Token', token)
      .set('Content-Type', 'application/json').send('{"fullName":');
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'INVALID_JSON');
  });
});

describe('missing prerequisites (503, nothing read or written)', () => {
  const ALL_MISSING = [
    { code: 'SHARED_ACCOUNTS_NOT_APPROVED', message: 'shared-account approval from the owner (AUTH_SHARED_ACCOUNTS_APPROVED)' },
    { code: 'AUTH_DB_USER_NOT_CONFIGURED', message: 'a restricted MySQL user for AuctionHub (AUTH_DB_USER / AUTH_DB_PASSWORD)' },
    { code: 'JWT_SECRET_NOT_CONFIGURED', message: 'a session signing secret of at least 32 bytes (JWT_ACCESS_SECRET)' },
  ];

  test('valid input + missing prerequisites → 503 REGISTRATION_UNAVAILABLE listing each one', async () => {
    const m = makeMocks({ missing: ALL_MISSING });
    const res = await register(makeApp(m), VALID);
    assert.equal(res.status, 503);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'REGISTRATION_UNAVAILABLE');
    assert.match(res.body.message, /isn't enabled yet/);
    assert.deepEqual(res.body.details.map((d) => d.code), ALL_MISSING.map((x) => x.code));
    assert.equal(m.calls.lookups.length, 0, 'no duplicate lookup before prerequisites pass');
    assert.equal(m.calls.created.length, 0, 'no insert');
  });

  test('in production the reasons drop technical detail', async () => {
    const m = makeMocks({ missing: ALL_MISSING });
    const res = await register(makeApp(m, { isProd: true }), VALID);
    assert.equal(res.status, 503);
    assert.doesNotMatch(res.body.message, /JWT_ACCESS_SECRET|AUTH_DB_USER|AUTH_SHARED/);
  });
});

describe('duplicates (409, generic message)', () => {
  test('email in use → 409, nothing inserted', async () => {
    const m = makeMocks({ emailTaken: true });
    const res = await register(makeApp(m), VALID);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'ACCOUNT_EXISTS');
    assert.match(res.body.message, /may already exist/);
    assert.equal(m.calls.created.length, 0);
  });

  test('duplicate lookup uses the normalised (trimmed, lower-case) email', async () => {
    const m = makeMocks({ emailTaken: true });
    await register(makeApp(m), { ...VALID, email: '  ASHA.R@example.com ' });
    assert.deepEqual(m.calls.lookups, ['asha.r@example.com']);
  });

  test('race: unique index fires on insert → still 409', async () => {
    const m = makeMocks({ dupOnInsert: true });
    const res = await register(makeApp(m), VALID);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'ACCOUNT_EXISTS');
  });
});

describe('successful registration (all prerequisites mocked as met)', () => {
  let m; let res;
  beforeEach(async () => {
    m = makeMocks();
    res = await register(makeApp(m), VALID);
  });

  test('201 with message, nextStep LOGIN and the normalised email; no id, hash, token or cookie', () => {
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body.data).sort(), ['email', 'message', 'nextStep']);
    assert.equal(res.body.data.nextStep, 'LOGIN');
    assert.equal(res.body.data.email, 'asha.r@example.com');
    assert.match(res.body.data.message, /Account created/);
    assert.doesNotMatch(JSON.stringify(res.body), /\$2[aby]\$|Harbour|token/i);
    assert.ok(!(res.headers['set-cookie'] ?? []).some((c) => c.startsWith('ah_rt=')), 'registration does not sign the user in');
  });

  test('stored values are normalised; only name, email and hash are passed to the insert', () => {
    const row = m.calls.created[0];
    assert.deepEqual(Object.keys(row).sort(), ['email', 'fullName', 'passwordHash']);
    assert.equal(row.fullName, 'Asha Raman');
    assert.equal(row.email, 'asha.r@example.com');
  });

  test('password stored as Spring-compatible $2a$ bcrypt that verifies', async () => {
    const { passwordHash } = m.calls.created[0];
    assert.match(passwordHash, SPRING_BCRYPT_RE);
    assert.ok(passwordHash.startsWith('$2a$10$'), 'cost from config, $2a$ prefix');
    assert.ok(await bcrypt.compare(VALID.password, passwordHash));
    assert.ok(!(await bcrypt.compare('wrong-password-1', passwordHash)));
  });

});

test('POST /api/auth/verify-email no longer exists', async () => {
  const app = makeApp(makeMocks());
  app.use((_req, res) => res.status(404).json({ success: false, code: 'NOT_FOUND' }));
  const { token, cookie } = await getCsrf(app);
  const res = await request(app).post('/api/auth/verify-email').set('Origin', ORIGIN).set('Cookie', cookie).set('X-CSRF-Token', token).send({ token: 'x'.repeat(43) });
  assert.equal(res.status, 404);
});

test('database down during duplicate check → 503 DATABASE_UNAVAILABLE', async () => {
  const m = makeMocks();
  m.accounts.emailExists = async () => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:12770'), { code: 'ECONNREFUSED' }); };
  const res = await register(makeApp(m), VALID);
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'DATABASE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(res.body), /127\.0\.0\.1|12770/);
});

test('rate limit → 429 RATE_LIMITED after the configured number of attempts', async () => {
  const m = makeMocks({ emailTaken: true });
  const app = makeApp(m, { registerRateLimit: { windowMs: 60_000, limit: 2 } });
  assert.equal((await register(app, VALID)).status, 409);
  assert.equal((await register(app, VALID)).status, 409);
  const res = await register(app, VALID);
  assert.equal(res.status, 429);
  assert.equal(res.body.code, 'RATE_LIMITED');
});

test('nothing sensitive was logged during this test file', () => {
  const all = logged.join('\n');
  assert.doesNotMatch(all, /Harbour!Lights7|\$2[aby]\$\d\d\$|ah_csrf=/);
});
