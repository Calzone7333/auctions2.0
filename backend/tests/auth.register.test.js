// POST /api/auth/register (fullName, email, password, confirmPassword + captcha): no email is sent and the member can
// log in at once. Also the OPTIONAL verify-email / resend-verification endpoints. HTTP tests with mocked
// prerequisites, repository, captcha and mailer.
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
  captchaId: '4f3c0d6e-8b9a-4c1d-9e2f-0a1b2c3d4e5f', captchaAnswer: 'GOOD',
});

/** In-memory stand-ins that record every call. */
function makeMocks({ missing = [], verifyMissing = missing, emailTaken = false, dupOnInsert = false, mailFails = false, stored = null, pending = null } = {}) {
  const calls = { prereq: 0, lookups: [], created: [], mails: [], captchas: [], verified: [], pendingLookups: [], replaced: [] };
  return {
    calls,
    checkPrerequisites: async () => { calls.prereq++; return missing; },
    checkVerificationPrerequisites: async () => verifyMissing,
    captcha: {
      create: () => ({ id: VALID.captchaId, image: 'data:image/svg+xml;base64,', expiresInSeconds: 300 }),
      verify: (id, answer) => { calls.captchas.push([id, answer]); return answer === 'GOOD'; },
    },
    verificationMailer: {
      async sendVerificationEmail(m) { if (mailFails) throw Object.assign(new Error('smtp down'), { code: 'ECONNECTION' }); calls.mails.push(m); },
    },
    accounts: {
      emailExists: async (email) => { calls.lookups.push(email); return emailTaken; },
      createAccount: async (row) => {
        if (dupOnInsert) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        calls.created.push(row);
        return 99;
      },
      findVerification: async () => stored,
      markEmailVerified: async (id, code) => { calls.verified.push([id, code]); return stored?.code === code; },
      findPendingRegistration: async (email, cooldown) => { calls.pendingLookups.push([email, cooldown]); return pending; },
      replaceVerificationCode: async (id, code) => { calls.replaced.push([id, code]); return true; },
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
    for (const f of ['fullName', 'email', 'password', 'confirmPassword', 'captchaId', 'captchaAnswer']) assert.ok(fieldsOf(res).includes(f), f);
    assert.equal(res.body.details.length, 6, 'the four registration fields and the captcha');
    assert.equal(m.calls.captchas.length, 0, 'an invalid body does not use up the captcha');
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

describe('registration closed to the public', () => {
  const closed = { registration: { open: false, allowedEmails: new Set(['divya@example.invalid']) } };
  test('403 before the email is looked up; an invited email (any capitals) may register', async () => {
    const m = makeMocks();
    const res = await register(makeApp(m, closed), VALID);
    assert.equal(res.status, 403); assert.equal(res.body.code, 'REGISTRATION_CLOSED');
    assert.equal(m.calls.lookups.length, 0); assert.equal(m.calls.created.length, 0);
    assert.equal((await register(makeApp(m, closed), { ...VALID, email: 'Divya@Example.invalid' })).status, 201);
  });
  test('/status tells the form; production is closed by default, other environments open', async () => {
    const status = async (c) => (await request(makeApp(makeMocks(), c)).get('/api/auth/status')).body.data.registration;
    assert.deepEqual([(await status(closed)).available, (await status(closed)).inviteOnly], [true, true]);
    assert.equal((await status({ registration: { open: false, allowedEmails: new Set() } })).available, false);
    const open = (e) => readAuthConfig(e).registration.open;
    assert.deepEqual([open({ NODE_ENV: 'production' }), open({ NODE_ENV: 'production', REGISTRATION_ENABLED: 'yes' }), open({ NODE_ENV: 'production', REGISTRATION_ENABLED: 'true' }), open({ NODE_ENV: 'development' }), open({ REGISTRATION_ENABLED: 'false' })],
      [false, false, true, true, false]);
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

  test('201 with message, nextStep LOGIN and the normalised email; no id, hash, code, token or cookie', () => {
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body.data).sort(), ['email', 'message', 'nextStep']);
    assert.equal(res.body.data.nextStep, 'LOGIN');
    assert.equal(res.body.data.email, 'asha.r@example.com');
    assert.match(res.body.data.message, /^Account created\. You can now log in\.$/);
    assert.doesNotMatch(JSON.stringify(res.body), /\$2[aby]\$|Harbour|token/i);
    assert.ok(!(res.headers['set-cookie'] ?? []).some((c) => c.startsWith('ah_rt=')), 'registration does not sign the user in');
  });

  test('stored values are normalised; only name, email and hash are passed to the insert', () => {
    const row = m.calls.created[0];
    assert.deepEqual(Object.keys(row).sort(), ['email', 'fullName', 'passwordHash']);
    assert.equal(row.fullName, 'Asha Raman');
    assert.equal(row.email, 'asha.r@example.com');
  });

  test('no email is sent; the captcha was checked once', () => {
    assert.deepEqual(m.calls.mails, []);
    assert.deepEqual(m.calls.captchas, [[VALID.captchaId, 'GOOD']]);
  });

  test('password stored as Spring-compatible $2a$ bcrypt that verifies', async () => {
    const { passwordHash } = m.calls.created[0];
    assert.match(passwordHash, SPRING_BCRYPT_RE);
    assert.ok(passwordHash.startsWith('$2a$10$'), 'cost from config, $2a$ prefix');
    assert.ok(await bcrypt.compare(VALID.password, passwordHash));
    assert.ok(!(await bcrypt.compare('wrong-password-1', passwordHash)));
  });

});

describe('captcha (as in the other application: required, checked after the body is valid)', () => {
  test('wrong answer → 400 CAPTCHA_INVALID; nothing looked up or created', async () => {
    const m = makeMocks();
    const res = await register(makeApp(m), { ...VALID, captchaAnswer: 'WRONG' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'CAPTCHA_INVALID');
    assert.equal(m.calls.prereq, 0); assert.equal(m.calls.lookups.length, 0); assert.equal(m.calls.created.length, 0);
  });

  test('GET /captcha returns a picture and is never cached', async () => {
    const res = await request(makeApp(makeMocks())).get('/api/auth/captcha');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.id, VALID.captchaId);
    assert.match(res.body.data.image, /^data:image\/svg\+xml;base64,/);
    assert.equal(res.headers['cache-control'], 'no-store');
  });
});

test('registration does not depend on SMTP: created although verification email is unavailable', async () => {
  const m = makeMocks({ mailFails: true, verifyMissing: [{ code: 'SMTP_NOT_CONFIGURED', message: 'email' }] });
  const res = await register(makeApp(m), VALID);
  assert.equal(res.status, 201); assert.equal(res.body.data.nextStep, 'LOGIN');
  assert.equal(m.calls.created.length, 1);
});

describe('POST /api/auth/verify-email (the other application\'s verify-signup-otp)', () => {
  async function verify(app, body) {
    const { token, cookie } = await getCsrf(app);
    return request(app).post('/api/auth/verify-email').set('Origin', ORIGIN).set('Cookie', cookie).set('X-CSRF-Token', token).send(body);
  }
  const STORED = { id: 99, fullName: 'Asha Raman', emailVerified: false, code: '042917' };

  test('right code → 200, nextStep LOGIN, the row is marked verified with that code', async () => {
    const m = makeMocks({ stored: STORED });
    const res = await verify(makeApp(m), { email: ' Asha.R@Example.com ', code: '042 917' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.nextStep, 'LOGIN');
    assert.deepEqual(m.calls.verified, [[99, '042917']]);
  });

  test('wrong code, unknown email or no code stored → the same 400 INVALID_CODE; nothing written', async () => {
    for (const [stored, code] of [[STORED, '042918'], [null, '042917'], [{ ...STORED, code: null }, '042917']]) {
      const m = makeMocks({ stored });
      const res = await verify(makeApp(m), { email: 'asha.r@example.com', code });
      assert.equal(res.status, 400); assert.equal(res.body.code, 'INVALID_CODE');
      assert.equal(m.calls.verified.length, 0);
    }
  });

  test('already verified → 400 EMAIL_ALREADY_VERIFIED; malformed code → 400 VALIDATION_ERROR', async () => {
    const m = makeMocks({ stored: { ...STORED, emailVerified: true, code: null } });
    assert.equal((await verify(makeApp(m), { email: 'asha.r@example.com', code: '042917' })).body.code, 'EMAIL_ALREADY_VERIFIED');
    const bad = await verify(makeApp(m), { email: 'asha.r@example.com', code: '42917' });
    assert.equal(bad.status, 400); assert.equal(bad.body.code, 'VALIDATION_ERROR');
  });

  test('prerequisites missing → 503, nothing read', async () => {
    const m = makeMocks({ verifyMissing: [{ code: 'SMTP_NOT_CONFIGURED', message: 'email' }], stored: STORED });
    const res = await verify(makeApp(m), { email: 'asha.r@example.com', code: '042917' });
    assert.equal(res.status, 503); assert.equal(res.body.code, 'VERIFICATION_UNAVAILABLE'); assert.equal(m.calls.verified.length, 0);
  });

  test('guessing is rate-limited per email (5 per 15 minutes in production)', async () => {
    const m = makeMocks({ stored: STORED });
    const app = makeApp(m, { verifyRateLimit: { windowMs: 60_000, perIp: 100, perEmail: 2 } });
    for (let i = 0; i < 2; i += 1) assert.equal((await verify(app, { email: 'asha.r@example.com', code: '000000' })).status, 400);
    assert.equal((await verify(app, { email: 'asha.r@example.com', code: '042917' })).status, 429);
  });
});

describe('POST /api/auth/resend-verification (send a new code)', () => {
  async function resend(app, body) {
    const { token, cookie } = await getCsrf(app);
    return request(app).post('/api/auth/resend-verification').set('Origin', ORIGIN).set('Cookie', cookie).set('X-CSRF-Token', token).send(body);
  }
  const BODY = { email: ' Asha.R@Example.com ', captchaId: VALID.captchaId, captchaAnswer: 'GOOD' };
  const PENDING = { id: 99, fullName: 'Asha Raman', coolingDown: false };

  test('pending Auctions2.0 registration → a new 6-digit code replaces the old one and is emailed', async () => {
    const m = makeMocks({ pending: PENDING });
    const res = await resend(makeApp(m), BODY);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(m.calls.pendingLookups, [['asha.r@example.com', 60]]);
    assert.equal(m.calls.replaced.length, 1);
    const [id, code] = m.calls.replaced[0];
    assert.equal(id, 99); assert.match(code, /^\d{6}$/);
    assert.deepEqual(m.calls.mails, [{ to: 'asha.r@example.com', fullName: 'Asha Raman', code }]);
    assert.ok(!JSON.stringify(res.body).includes(code), 'the code is only in the email');
  });

  test('unknown, verified, other-application or cooling-down account → the SAME answer, nothing written or sent', async () => {
    const sent = await resend(makeApp(makeMocks({ pending: PENDING })), BODY);
    for (const pending of [null, { ...PENDING, coolingDown: true }]) {
      const m = makeMocks({ pending });
      const res = await resend(makeApp(m), BODY);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, sent.body);
      assert.equal(m.calls.replaced.length, 0); assert.equal(m.calls.mails.length, 0);
    }
  });

  test('email failure is not revealed (same answer)', async () => {
    const ok = await resend(makeApp(makeMocks({ pending: PENDING })), BODY);
    const res = await resend(makeApp(makeMocks({ pending: PENDING, mailFails: true })), BODY);
    assert.equal(res.status, 200); assert.deepEqual(res.body, ok.body);
  });

  test('captcha required (wrong → 400 CAPTCHA_INVALID, nothing looked up); strict body', async () => {
    const m = makeMocks({ pending: PENDING });
    const bad = await resend(makeApp(m), { ...BODY, captchaAnswer: 'BAD' });
    assert.equal(bad.status, 400); assert.equal(bad.body.code, 'CAPTCHA_INVALID');
    assert.equal(m.calls.pendingLookups.length, 0);
    const extra = await resend(makeApp(m), { ...BODY, role: 'ADMIN' });
    assert.equal(extra.status, 400); assert.equal(extra.body.code, 'VALIDATION_ERROR');
    const none = await resend(makeApp(m), { email: 'asha.r@example.com' });
    assert.equal(none.status, 400);
  });

  test('CSRF required; prerequisites missing → 503, nothing read', async () => {
    const m = makeMocks({ pending: PENDING });
    const noCsrf = await request(makeApp(m)).post('/api/auth/resend-verification').set('Origin', ORIGIN).send(BODY);
    assert.equal(noCsrf.status, 403);
    const off = makeMocks({ pending: PENDING, verifyMissing: [{ code: 'SMTP_NOT_CONFIGURED', message: 'email' }] });
    assert.equal((await resend(makeApp(off), BODY)).status, 503);
    assert.equal(off.calls.pendingLookups.length, 0);
  });

  test('rate-limited per email', async () => {
    const app = makeApp(makeMocks({ pending: null }));
    let last;
    for (let i = 0; i < 31; i += 1) last = await resend(app, BODY);
    assert.equal(last.status, 429); assert.equal(last.body.code, 'RATE_LIMITED');
  });
});

test('database down during duplicate check → 503 DATABASE_UNAVAILABLE', async () => {
  const m = makeMocks();
  m.accounts.emailExists = async () => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), { code: 'ECONNREFUSED' }); };
  const res = await register(makeApp(m), VALID);
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'DATABASE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(res.body), /127\.0\.0\.1|3306/);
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
