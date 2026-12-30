// END-TO-END INTEGRATION on REAL MySQL, never the shared database.
//
// Boots the actual application (src/app.js: production wiring, no mocks, no injected services) against a SEPARATE LOCAL
// throwaway MySQL 8.0.46 (scripts/testdb.mjs: 127.0.0.1:33306, loopback only) in its own database `auctionhub_it`:
//   - production table structure (tests/fixtures/aquection-structure.sql, copied from SHOW CREATE TABLE) + synthetic rows
//     standing in for the other application's existing users, payments and saved auctions;
//   - the REAL migration files 001 (public sessions) and 002 (admin accounts);
//   - restricted accounts created from the EXACT grant SQL in the docs the DBA will use (database and user names swapped):
//     dba-requirements.md §2.1 (read) and §2.2 (public sign-in), admin-auth.md §2 (admin sign-in),
//     docs/sql/auctionhub_writer.grants.sql (admin Add/Edit);
//   - the first admin created by the same provisioning code as scripts/provision-admin.js.
// Then it drives registration, login (existing + new), refresh, logout, protected routes, admin sign-in and admin
// Add/Edit/Publish/Unpublish over HTTP, and checks the rows in MySQL directly.
//
// Safety: host/port/database are constants and asserted; backend/.env is never read; the root connection is refused
// unless it is 127.0.0.1:33306. Skipped when the local server isn't running (npm run testdb:up).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { TESTDB_HOME, isUp } from '../scripts/testdb.mjs';

const HOST = '127.0.0.1';
const PORT = 33306;
const DB = 'auctionhub_it';
const ORIGIN = 'http://localhost:5173';
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const available = await isUp();

const secret = () => randomBytes(24).toString('base64url');
const ACCOUNTS = {
  ro: { user: 'it_ro', password: secret() },
  auth: { user: 'it_auth_app', password: secret() },
  admin: { user: 'it_admin_app', password: secret() },
  writer: { user: 'it_writer', password: secret() },
};

/** Statements of the first ```sql block after `heading` in a markdown file. */
async function sqlBlockAfter(file, heading) {
  const md = (await readFile(path.join(BACKEND, file), 'utf8')).replace(/\r\n/g, '\n');
  const from = md.indexOf(heading);
  assert.ok(from >= 0, `${heading} not found in ${file}`);
  const inside = md.lastIndexOf('```sql\n', from) > md.lastIndexOf('\n```\n', from);
  const start = (inside ? md.lastIndexOf('```sql\n', from) : md.indexOf('```sql\n', from)) + 7;
  return md.slice(start, md.indexOf('\n```', start));
}
/** GRANT statements only, from the doc's SQL, retargeted at the local database and test account. */
const grantsFrom = (sql, docUser, acct) => sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((s) => s.trim()).filter((s) => /^GRANT /i.test(s))
  .map((s) => s.replaceAll('`aquection_db`', `\`${DB}\``).replaceAll('aquection_db.', `${DB}.`)
    .replaceAll(`'${docUser}'@'localhost'`, `'${acct.user}'@'localhost'`));

/** "Spring" bcrypt hash as the other application stores it ($2a$, cost 10 or 12). */
const springHash = async (pw, cost) => (await bcrypt.hash(pw, cost)).replace(/^\$2b\$/, '$2a$');

const EXISTING = {
  legacy: { id: 1, email: 'legacy.member@example.invalid', password: 'Legacy1pw', cost: 10 }, // 9 chars: older, shorter password
  cost12: { id: 2, email: 'cost12.member@example.invalid', password: 'Older-Member-12', cost: 12 },
  blocked: { id: 3, email: 'blocked.member@example.invalid', password: 'Blocked-Member-3', cost: 10 },
  otherAdmin: { id: 4, email: 'other.app.admin@example.invalid', password: 'OtherApp-Admin-4', cost: 10 }, // role ADMIN in users
  // Registered in the OTHER application and never verified (is_email_verified 0, its code still stored): must keep signing in.
  unverified: { id: 5, email: 'unverified.member@example.invalid', password: 'Never-Verified-5', cost: 10 },
};
const LAST_EXISTING_ID = 5;
const CAPTCHA = { captchaId: '4f3c0d6e-8b9a-4c1d-9e2f-0a1b2c3d4e5f', captchaAnswer: 'IT-PASS' };
const NEW_USER = { fullName: 'Kavya Raman', email: '  Kavya.New@Example.INVALID ', password: 'Monsoon-Harbour-27' };

describe('end-to-end on real MySQL (separate local database, actual app wiring)', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let root; let app;
  let usersFingerprint; let paymentsChecksum; let savedChecksum;

  const one = async (sql, params) => (await root.query(sql, params))[0][0];
  const all = async (sql, params) => (await root.query(sql, params))[0];
  // Every column of the existing members except the three that sign-in itself changes, exactly as the other application's
  // sign-in does (failed_attempt, lock_time and updated_at; decision 28 Dec 2026). Those are checked separately.
  const fingerprintExisting = () => one(`SELECT COUNT(*) n, BIT_XOR(CRC32(CONCAT_WS('|', id, email, password_hash, IFNULL(full_name,'~'),
      IFNULL(phone_number,'~'), IFNULL(role,'~'), IFNULL(account_type,'~'), IFNULL(plan_expiry_date,'~'), CAST(blocked AS UNSIGNED),
      IFNULL(CAST(is_verified AS UNSIGNED),'~'), IFNULL(CAST(is_email_verified AS UNSIGNED),'~'), IFNULL(email_verification_token,'~'),
      IFNULL(locked_until,'~'), IFNULL(reset_password_token,'~'), IFNULL(created_at,'~'), copy_count))) fp FROM users WHERE id <= ${LAST_EXISTING_ID}`);
  const checksum = async (t) => (await one(`CHECKSUM TABLE ${t} EXTENDED`)).Checksum;

  before(async () => {
    root = await mysql.createConnection({ host: HOST, port: PORT, user: 'root', password: '', multipleStatements: true, dateStrings: true });
    const [[{ h, p }]] = await root.query('SELECT @@hostname AS h, @@port AS p');
    assert.equal(Number(p), PORT, 'must be the local throwaway server');
    void h;

    // 1. Database with the production structure and synthetic "other application" data.
    await root.query(`DROP DATABASE IF EXISTS \`${DB}\`; CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; USE \`${DB}\`;`);
    await root.query(await readFile(path.join(BACKEND, 'tests', 'fixtures', 'aquection-structure.sql'), 'utf8'));
    const rows = [];
    for (const [k, u] of Object.entries(EXISTING)) {
      rows.push([u.id, u.email, await springHash(u.password, u.cost), `Member ${k}`, k === 'legacy' ? '+919876543210' : null,
        k === 'otherAdmin' ? 'ADMIN' : 'USER', k === 'legacy' ? 'PREMIUM' : 'FREE', k === 'legacy' ? '2027-06-30 00:00:00.000000' : null,
        k === 'blocked' ? 1 : 0, 1, k === 'unverified' ? 0 : 1, k === 'unverified' ? '314159' : null, 3, '2026-01-15 10:00:00.000000', '2026-02-01 10:00:00.000000']);
    }
    await root.query(`INSERT INTO users (id, email, password_hash, full_name, phone_number, role, account_type, plan_expiry_date,
      blocked, is_verified, is_email_verified, email_verification_token, copy_count, created_at, updated_at) VALUES ?`, [rows]);
    await root.query(`INSERT INTO auctions (id, property_id, title, bank_name, city_name, property_type, reserve_price, auction_date,
      is_active, description, bank_contact_details, created_at, updated_at, created_by_email) VALUES
      (1, 'IT0000000000001', 'IT Seeded flat', 'Test Bank', 'Chennai', 'Residential Flat', 2500000.00, '2027-05-10 11:00:00', b'1',
       'Synthetic', 'Branch manager, Test Bank', '2026-12-01 10:00:00.000000', '2026-12-01 10:00:00.000000', 'seed@example.invalid')`);
    await root.query(`INSERT INTO payments (id, amount, created_at, currency, description, order_id, status, user_id)
      VALUES (1, 99900, '2026-11-01 10:00:00.000000', 'INR', 'Premium Membership upgrade', 'order_IT0001', 'created', 1)`);
    await root.query('INSERT INTO user_saved_auctions (user_id, auction_id) VALUES (1, 1)');

    // 2. The real migration files.
    // 004: the sign-in account reads the paid periods (Premium bought in Auctions2.0); MySQL needs the table for that grant.
    for (const f of ['001_auctionhub_auth.up.sql', '002_auctionhub_admins.up.sql', '004_auctionhub_payments.up.sql', '007_auctionhub_payment_mode_refunds.up.sql']) {
      await root.query(await readFile(path.join(BACKEND, 'migrations', f), 'utf8'));
    }

    // 3. Restricted accounts, from the exact grant SQL in the docs.
    const grants = [
      ...grantsFrom(await sqlBlockAfter('docs/dba-requirements.md', '### 2.1 `auctionhub_ro`'), 'auctionhub_ro', ACCOUNTS.ro),
      ...grantsFrom(await sqlBlockAfter('docs/dba-requirements.md', '### 2.2 `auctionhub_app`'), 'auctionhub_app', ACCOUNTS.auth),
      ...grantsFrom(await sqlBlockAfter('docs/admin-auth.md', "CREATE USER 'auctionhub_admin_app'"), 'auctionhub_admin_app', ACCOUNTS.admin),
      ...grantsFrom(await readFile(path.join(BACKEND, 'docs', 'sql', 'auctionhub_writer.grants.sql'), 'utf8'), 'auctionhub_writer', ACCOUNTS.writer),
    ];
    assert.ok(grants.length >= 12, `expected the documented grants, got ${grants.length}`);
    for (const a of Object.values(ACCOUNTS)) {
      await root.query(`DROP USER IF EXISTS '${a.user}'@'localhost'`);
      await root.query(`CREATE USER '${a.user}'@'localhost' IDENTIFIED BY ?`, [a.password]);
    }
    for (const g of grants) await root.query(g);

    usersFingerprint = await fingerprintExisting();
    paymentsChecksum = await checksum('payments');
    savedChecksum = await checksum('user_saved_auctions');

    // 4. Configuration as an operator would set it in backend/.env (here: process env of this test process only).
    Object.assign(process.env, {
      NODE_ENV: 'test', CORS_ORIGIN: ORIGIN,
      DB_HOST: HOST, DB_PORT: String(PORT), DB_NAME: DB, DB_USER: ACCOUNTS.ro.user, DB_PASSWORD: ACCOUNTS.ro.password,
      AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: ACCOUNTS.auth.user, AUTH_DB_PASSWORD: ACCOUNTS.auth.password,
      JWT_ACCESS_SECRET: secret() + secret(), AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
      // For the OPTIONAL verification endpoints only. A closed local port: the email fails at once; the code is read from MySQL.
      // The mailer itself is covered by auth.captcha-mail.test.js. Nothing leaves this machine.
      SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'it-mailer', SMTP_PASSWORD: secret(), SMTP_FROM: 'no-reply@example.invalid',
      ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: ACCOUNTS.admin.user, ADMIN_DB_PASSWORD: ACCOUNTS.admin.password,
      ADMIN_JWT_SECRET: secret() + secret(), ADMIN_SETUP_KEY: secret() + secret(),
      ADMIN_PANEL_APPROVED: 'true', ADMIN_WRITES_APPROVED: 'true',
      DB_WRITE_USER: ACCOUNTS.writer.user, DB_WRITE_PASSWORD: ACCOUNTS.writer.password,
      DB_WRITE_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
      // The server's RSA key, pinned for every restricted account (config/dbTransport.js); same file the DBA would give.
      DB_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
    });
    app = (await import('../src/app.js')).default;
    // The picture captcha can't be read by a test. Accept one fixed test answer on top of the real check (the real
    // service, used by this same app, is still asked for every other answer; its rules are unit-tested).
    const captcha = (await import('../src/auth/auth.routes.js')).sharedCaptcha();
    const realVerify = captcha.verify.bind(captcha);
    captcha.verify = (id, answer) => answer === 'IT-PASS' || realVerify(id, answer);
  });

  after(async () => {
    await root?.end();
    const { closeAuthDb } = await import('../src/auth/authDb.js');
    const { closeAdminDb } = await import('../src/adminAuth/adminDb.js');
    await closeAuthDb(); await closeAdminDb();
    const { getPool } = await import('../src/config/db.js');
    await getPool().end().catch(() => {});
    const { getWriterPool, readWriterConfig } = await import('../src/admin/writerDb.js');
    await getWriterPool(readWriterConfig()).end().catch(() => {});
  });

  // ---------------------------------------------------------------- tiny cookie-aware client
  const jar = () => {
    const cookies = new Map();
    const keep = (res) => {
      for (const c of res.headers['set-cookie'] ?? []) {
        const [pair, ...attrs] = c.split(';');
        const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
        if (!value || attrs.some((a) => /expires=Thu, 01 Jan 1970/i.test(a))) cookies.delete(name); else cookies.set(name, value);
      }
      return res;
    };
    const header = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    return {
      cookies,
      async csrf(pathname = '/api/auth/csrf') { return keep(await request(app).get(pathname)).body.data.csrfToken; },
      async send(method, url, body, { token, bearer } = {}) {
        let r = request(app)[method](url).set('Origin', ORIGIN);
        if (cookies.size) r = r.set('Cookie', header());
        if (token) r = r.set('X-CSRF-Token', token);
        if (bearer) r = r.set('Authorization', `Bearer ${bearer}`);
        return keep(await (body === undefined ? r : r.send(body)));
      },
    };
  };
  const signIn = async (email, password) => {
    const c = jar(); const token = await c.csrf();
    const res = await c.send('post', '/api/auth/login', { email, password, ...CAPTCHA }, { token });
    return { c, token, res, at: res.body?.data?.accessToken };
  };

  // ================================================================= public registration and login
  test('status: the documented accounts and the real migration satisfy every prerequisite (grant check on SHOW GRANTS)', async () => {
    const { data } = (await request(app).get('/api/auth/status')).body;
    assert.equal(data.registration.available, true, JSON.stringify(data.registration));
    assert.equal(data.signIn.available, true, JSON.stringify(data.signIn));
    assert.equal(data.passwordReset.available, false, 'password reset stays off');
    assert.deepEqual(data.accountChanges, { available: false });
  });

  test('registration inserts ONE new row, exactly as the other application\'s registerUser(): is_verified 1; no code, no email', async () => {
    const before = (await one('SELECT COUNT(*) n FROM users')).n;
    const c = jar(); const token = await c.csrf();
    const wrongCaptcha = await c.send('post', '/api/auth/register', { ...NEW_USER, confirmPassword: NEW_USER.password, ...CAPTCHA, captchaAnswer: 'nope' }, { token });
    assert.equal(wrongCaptcha.status, 400); assert.equal(wrongCaptcha.body.code, 'CAPTCHA_INVALID');
    const res = await c.send('post', '/api/auth/register', { ...NEW_USER, confirmPassword: NEW_USER.password, ...CAPTCHA }, { token });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.nextStep, 'LOGIN');
    assert.equal(res.body.data.email, 'kavya.new@example.invalid');
    assert.equal((await one('SELECT COUNT(*) n FROM users')).n, before + 1);
    const row = await one(`SELECT id, email, full_name, role, account_type, CAST(blocked AS UNSIGNED) blocked, copy_count,
      CAST(is_verified AS UNSIGNED) v, CAST(is_email_verified AS UNSIGNED) ev, failed_attempt, lock_time, phone_number, password_hash,
      email_verification_token code, TIMESTAMPDIFF(SECOND, created_at, NOW(6)) age, created_at = updated_at same
      FROM users WHERE email = 'kavya.new@example.invalid'`);
    assert.ok(row.id > LAST_EXISTING_ID, 'a new id, not an existing row');
    // The Auctions2.0 registration record, written in the same transaction.
    const reg = await one('SELECT user_id, TIMESTAMPDIFF(SECOND, registered_at, UTC_TIMESTAMP(6)) age, registered_at = code_sent_at same FROM auctionhub_registrations');
    assert.equal(Number(reg.user_id), Number(row.id), 'exactly one registration record, for the new row');
    assert.ok(Math.abs(Number(reg.age)) < 120); assert.equal(Number(reg.same), 1);
    assert.deepEqual({ ...row, id: undefined, password_hash: undefined, code: undefined, age: undefined }, {
      id: undefined, email: 'kavya.new@example.invalid', full_name: 'Kavya Raman', role: 'USER', account_type: 'FREE', blocked: 0, copy_count: 0,
      v: 1, ev: 0, failed_attempt: 0, lock_time: null, phone_number: null, password_hash: undefined, code: undefined, age: undefined, same: 1,
    });
    assert.equal(row.code, null, 'no code is generated');
    assert.ok(Math.abs(Number(row.age)) < 120, 'created_at in the server clock (AUTH_LEGACY_TIME_ZONE=SYSTEM)');
    assert.match(row.password_hash, /^\$2a\$12\$[./0-9A-Za-z]{53}$/);
    assert.notEqual(row.password_hash, NEW_USER.password);
  });

  test('new registration signs in straight away with its email unverified; a wrong password is still refused', async () => {
    assert.equal((await signIn('kavya.new@example.invalid', 'Not-The-Password-1')).res.status, 401);
    const { res, c, token } = await signIn('kavya.new@example.invalid', NEW_USER.password);
    assert.equal(res.status, 200, JSON.stringify(res.body)); assert.equal(res.body.data.user.emailVerified, false);
    assert.equal(c.cookies.has('ah_rt'), true);
    assert.deepEqual(await one("SELECT failed_attempt n FROM users WHERE email = 'kavya.new@example.invalid'"), { n: 0 }, 'the right password cleared the count');
    assert.equal((await c.send('post', '/api/auth/logout', {}, { token })).status, 204);
  });

  test('existing account of the other application with is_email_verified 0 signs in', async () => {
    const { res, c, token } = await signIn(EXISTING.unverified.email, EXISTING.unverified.password);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.emailVerified, false);
    assert.deepEqual(await one('SELECT CAST(is_email_verified AS UNSIGNED) ev, email_verification_token code FROM users WHERE id = ?', [EXISTING.unverified.id]),
      { ev: 0, code: '314159' }, 'its verification state is left exactly as the other application wrote it');
    assert.equal((await c.send('post', '/api/auth/logout', {}, { token })).status, 204);
    // "Send a new code" does nothing for it (not an Auctions2.0 registration), with the same answer as for anyone.
    const r = jar(); const t = await r.csrf();
    const resend = await r.send('post', '/api/auth/resend-verification', { email: EXISTING.unverified.email, ...CAPTCHA }, { token: t });
    assert.equal(resend.status, 200);
    assert.equal((await one('SELECT email_verification_token code FROM users WHERE id = ?', [EXISTING.unverified.id])).code, '314159');
  });

  test('resend: within a minute nothing changes; after it a code is stored (users + registration record)', async () => {
    const c = jar(); const token = await c.csrf();
    const before = await one("SELECT u.email_verification_token code, r.code_sent_at sent FROM users u JOIN auctionhub_registrations r ON r.user_id = u.id WHERE u.email = 'kavya.new@example.invalid'");
    const soon = await c.send('post', '/api/auth/resend-verification', { email: 'kavya.new@example.invalid', ...CAPTCHA }, { token });
    assert.equal(soon.status, 200, JSON.stringify(soon.body));
    assert.deepEqual(await one("SELECT u.email_verification_token code, r.code_sent_at sent FROM users u JOIN auctionhub_registrations r ON r.user_id = u.id WHERE u.email = 'kavya.new@example.invalid'"), before);
    await root.query('UPDATE auctionhub_registrations SET code_sent_at = code_sent_at - INTERVAL 2 MINUTE');
    let after;
    for (let i = 0; i < 5; i += 1) { // a new random code can, rarely, equal the old one
      const r = await c.send('post', '/api/auth/resend-verification', { email: ' Kavya.New@example.invalid', ...CAPTCHA }, { token });
      assert.equal(r.status, 200); assert.equal(r.body.data.message, soon.body.data.message, 'same answer either way');
      after = await one("SELECT u.email_verification_token code, TIMESTAMPDIFF(SECOND, r.code_sent_at, UTC_TIMESTAMP(6)) ago FROM users u JOIN auctionhub_registrations r ON r.user_id = u.id WHERE u.email = 'kavya.new@example.invalid'");
      if (after.code !== before.code) break;
      await root.query('UPDATE auctionhub_registrations SET code_sent_at = code_sent_at - INTERVAL 2 MINUTE');
    }
    assert.match(after.code, /^\d{6}$/); assert.notEqual(after.code, before.code);
    assert.ok(Math.abs(Number(after.ago)) < 120, 'send time recorded');
    const old = await c.send('post', '/api/auth/verify-email', { email: 'kavya.new@example.invalid', code: after.code === '000000' ? '000001' : '000000' }, { token });
    assert.equal(old.status, 400, 'a code that is not the stored one is refused'); assert.equal(old.body.code, 'INVALID_CODE');
  });

  test('email verification: wrong code refused; the stored code sets is_email_verified 1 and clears the code; only once', async () => {
    const c = jar(); const token = await c.csrf();
    const { code } = await one("SELECT email_verification_token code FROM users WHERE email = 'kavya.new@example.invalid'");
    const wrong = await c.send('post', '/api/auth/verify-email', { email: 'kavya.new@example.invalid', code: code === '000000' ? '000001' : '000000' }, { token });
    assert.equal(wrong.status, 400); assert.equal(wrong.body.code, 'INVALID_CODE');
    const ok = await c.send('post', '/api/auth/verify-email', { email: ' KAVYA.new@example.invalid', code }, { token });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.data.nextStep, 'LOGIN');
    const row = await one("SELECT CAST(is_email_verified AS UNSIGNED) ev, email_verification_token code FROM users WHERE email = 'kavya.new@example.invalid'");
    assert.deepEqual(row, { ev: 1, code: null });
    const again = await c.send('post', '/api/auth/verify-email', { email: 'kavya.new@example.invalid', code }, { token });
    assert.equal(again.status, 400); assert.equal(again.body.code, 'EMAIL_ALREADY_VERIFIED');
  });

  test('duplicate email (any case, spaces) → 409 and no second row; invalid input → 400 and no row', async () => {
    const c = jar(); const token = await c.csrf();
    const dup = await c.send('post', '/api/auth/register', { ...NEW_USER, email: 'KAVYA.NEW@example.invalid', confirmPassword: NEW_USER.password, ...CAPTCHA }, { token });
    assert.equal(dup.status, 409); assert.equal(dup.body.code, 'ACCOUNT_EXISTS');
    const existing = await c.send('post', '/api/auth/register', { fullName: 'Someone Else', email: EXISTING.cost12.email, password: 'Fresh-Harbour-99', confirmPassword: 'Fresh-Harbour-99', ...CAPTCHA }, { token });
    assert.equal(existing.status, 409, 'an existing member email is refused, the row is untouched');
    const short = await c.send('post', '/api/auth/register', { fullName: 'Short Pass', email: 'short@example.invalid', password: 'Short-1234', confirmPassword: 'Short-1234', ...CAPTCHA }, { token });
    assert.equal(short.status, 400); assert.match(JSON.stringify(short.body.details), /at least 12/);
    const sneaky = await c.send('post', '/api/auth/register', { ...NEW_USER, email: 'sneaky@example.invalid', confirmPassword: NEW_USER.password, role: 'ADMIN', ...CAPTCHA }, { token });
    assert.equal(sneaky.status, 400, 'role cannot be chosen');
    const noCsrf = await jar().send('post', '/api/auth/register', { ...NEW_USER, email: 'nocsrf@example.invalid', confirmPassword: NEW_USER.password, ...CAPTCHA });
    assert.equal(noCsrf.status, 403);
    assert.equal((await one("SELECT COUNT(*) n FROM users WHERE email IN ('kavya.new@example.invalid','short@example.invalid','sneaky@example.invalid','nocsrf@example.invalid')")).n, 1);
  });

  test('invalid credentials: wrong password counted in failed_attempt (as the other application); unknown email 401; blocked 403', async () => {
    const wrong = await signIn(EXISTING.legacy.email, 'Not-The-Password-1');
    const unknown = await signIn('nobody@example.invalid', 'Not-The-Password-1');
    for (const r of [wrong, unknown]) { assert.equal(r.res.status, 401); assert.equal(r.res.body.code, 'INVALID_CREDENTIALS'); }
    assert.match(wrong.res.body.message, /Attempt 1 of 5/);
    assert.deepEqual(await one('SELECT failed_attempt n, lock_time t FROM users WHERE id = ?', [EXISTING.legacy.id]), { n: 1, t: null });
    const blocked = await signIn(EXISTING.blocked.email, EXISTING.blocked.password);
    assert.equal(blocked.res.status, 403); assert.equal(blocked.res.body.code, 'ACCOUNT_DISABLED');
  });

  test('existing members sign in with their current $2a$10$ / $2a$12$ hashes (including a pre-policy 9-character password)', async () => {
    for (const u of [EXISTING.legacy, EXISTING.cost12]) {
      const { res, at } = await signIn(u.email.toUpperCase(), u.password);
      assert.equal(res.status, 200, `${u.email}: ${JSON.stringify(res.body)}`);
      assert.ok(at);
      assert.equal(res.body.data.user.email, u.email);
      assert.equal(res.body.data.user.passwordHash, undefined);
    }
    const premium = (await signIn(EXISTING.legacy.email, EXISTING.legacy.password)).res.body.data.user;
    assert.deepEqual([premium.accountType, premium.planExpiry], ['FREE', null], 'Premium from the other application is not accepted until a person verifies it');
    assert.equal((await one('SELECT failed_attempt n FROM users WHERE id = ?', [EXISTING.legacy.id])).n, 0, 'a correct password resets the count');
  });

  test('lock-out on the real columns: 5th wrong password sets lock_time; locked 15 minutes even with the right password; then cleared', async () => {
    const email = 'kavya.new@example.invalid';
    for (let i = 1; i <= 4; i += 1) {
      const r = await signIn(email, 'Not-The-Password-1');
      assert.equal(r.res.status, 401); assert.match(r.res.body.message, new RegExp(`Attempt ${i} of 5`));
    }
    const fifth = await signIn(email, 'Not-The-Password-1');
    assert.equal(fifth.res.status, 403); assert.equal(fifth.res.body.code, 'ACCOUNT_LOCKED');
    const locked = await one('SELECT failed_attempt n, TIMESTAMPDIFF(SECOND, lock_time, NOW(6)) ago FROM users WHERE email = ?', [email]);
    assert.equal(locked.n, 5); assert.ok(Math.abs(Number(locked.ago)) < 120, 'lock_time = now, in the server clock');
    const right = await signIn(email, NEW_USER.password);
    assert.equal(right.res.status, 403, 'locked even with the right password'); assert.equal(right.at, undefined);
    // 16 minutes later (moved back in MySQL, as the clock would): the lock has run out.
    await root.query('UPDATE users SET lock_time = lock_time - INTERVAL 16 MINUTE WHERE email = ?', [email]);
    const after = await signIn(email, NEW_USER.password);
    assert.equal(after.res.status, 200, JSON.stringify(after.res.body));
    assert.deepEqual(await one('SELECT failed_attempt n, lock_time t FROM users WHERE email = ?', [email]), { n: 0, t: null });
    assert.equal((await after.c.send('post', '/api/auth/logout', {}, { token: after.token })).status, 204, 'leave no open sign-in for the next tests');
  });

  test('the newly registered user signs in; protected routes need the token; session data comes from the database', async () => {
    const { c, res, at } = await signIn('kavya.new@example.invalid', NEW_USER.password);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.role, 'USER'); assert.equal(res.body.data.user.accountType, 'FREE');
    assert.ok(c.cookies.has('ah_rt'), 'HttpOnly refresh cookie set');
    const setCookie = res.headers['set-cookie'].find((s) => s.startsWith('ah_rt='));
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /Secure/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Path=\/api\/auth/);
    assert.equal((await request(app).get('/api/me/profile')).status, 401);
    const profile = await request(app).get('/api/me/profile').set('Authorization', `Bearer ${at}`);
    assert.equal(profile.status, 200); assert.equal(profile.body.data.email, 'kavya.new@example.invalid');
    // Full auction details over real auction data: signed out → 401; a Free member is refused, since they are Premium.
    assert.equal((await request(app).get('/api/auctions/1/full')).status, 401);
    const full = await request(app).get('/api/auctions/1/full').set('Authorization', `Bearer ${at}`);
    assert.equal(full.status, 403); assert.equal(full.body.code, 'PREMIUM_REQUIRED'); assert.equal(full.body.data, undefined);
    // One session row in AuctionHub's own table; nothing written to users by signing in.
    const s = await one('SELECT COUNT(*) n FROM auctionhub_refresh_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = ? AND t.revoked_at IS NULL', ['kavya.new@example.invalid']);
    assert.equal(s.n, 1, 'one open sign-in (the lock-out test logged its own out)');
  });

  test('refresh rotates the token in MySQL; replaying a used token ends the whole sign-in (reuse detection)', async () => {
    const { c, token } = await signIn(EXISTING.cost12.email, EXISTING.cost12.password);
    const first = c.cookies.get('ah_rt');
    const r1 = await c.send('post', '/api/auth/refresh', {}, { token });
    assert.equal(r1.status, 200, JSON.stringify(r1.body)); assert.ok(r1.body.data.accessToken);
    assert.notEqual(c.cookies.get('ah_rt'), first, 'cookie rotated');
    const fam = await one('SELECT family_id f, COUNT(*) n, SUM(used_at IS NOT NULL) used FROM auctionhub_refresh_tokens WHERE user_id = ? GROUP BY family_id ORDER BY MAX(id) DESC LIMIT 1', [EXISTING.cost12.id]);
    assert.equal(Number(fam.n), 2); assert.equal(Number(fam.used), 1);
    // Past the 10-second two-tab grace window, as a thief replaying an old cookie would be.
    await root.query('UPDATE auctionhub_refresh_tokens SET used_at = used_at - INTERVAL 1 MINUTE WHERE family_id = ? AND used_at IS NOT NULL', [fam.f]);
    const thief = jar(); thief.cookies.set('ah_rt', first); const tt = await thief.csrf();
    const replay = await thief.send('post', '/api/auth/refresh', {}, { token: tt });
    assert.equal(replay.status, 401); assert.equal(replay.body.code, 'SESSION_REVOKED');
    const revoked = await all('SELECT DISTINCT revoked_reason r FROM auctionhub_refresh_tokens WHERE family_id = ?', [fam.f]);
    assert.deepEqual(revoked.map((x) => x.r), ['reuse_detected']);
    assert.equal((await c.send('post', '/api/auth/refresh', {}, { token })).status, 401, 'the legitimate tab is signed out too');
  });

  test('logout revokes the sign-in in MySQL and clears the cookie; refresh afterwards → 401', async () => {
    const { c, token } = await signIn('kavya.new@example.invalid', NEW_USER.password);
    const out = await c.send('post', '/api/auth/logout', {}, { token });
    assert.equal(out.status, 204);
    assert.equal(c.cookies.has('ah_rt'), false);
    const after = await c.send('post', '/api/auth/refresh', {}, { token });
    assert.equal(after.status, 401);
    const open = await one(`SELECT COUNT(*) n FROM auctionhub_refresh_tokens t JOIN users u ON u.id = t.user_id
      WHERE u.email = 'kavya.new@example.invalid' AND t.revoked_at IS NULL AND t.used_at IS NULL`);
    assert.equal(open.n, 1, 'only the earlier test\'s sign-in is still open; this one is revoked');
  });

  test('account changes stay off over the real stack (503), and MySQL itself refuses changes by the sign-in account', async () => {
    const { at, c, token } = await signIn(EXISTING.legacy.email, EXISTING.legacy.password);
    for (const [m, u, b] of [['patch', '/api/me/profile', { fullName: 'Changed Name' }], ['put', '/api/me/saved-auctions/1'], ['delete', '/api/me/saved-auctions/1'],
      ['post', '/api/me/password', { currentPassword: EXISTING.legacy.password, password: 'Another-Harbour-88', confirmPassword: 'Another-Harbour-88' }]]) {
      const res = await c.send(m, u, b, { token, bearer: at });
      assert.equal(res.status, 503, `${m} ${u}`); assert.equal(res.body.code, 'ACCOUNT_CHANGES_UNAVAILABLE');
    }
    assert.deepEqual((await request(app).get('/api/me/saved-auctions/ids').set('Authorization', `Bearer ${at}`)).body.data, [1], 'reading still works');
    const appConn = await mysql.createConnection({ host: HOST, port: PORT, database: DB, user: ACCOUNTS.auth.user, password: ACCOUNTS.auth.password });
    try {
      for (const sql of ['UPDATE users SET full_name = full_name WHERE id = 1', 'UPDATE users SET password_hash = password_hash WHERE id = 1',
        'UPDATE users SET blocked = 0 WHERE id = 1', 'UPDATE users SET role = role WHERE id = 1', 'UPDATE users SET account_type = account_type WHERE id = 1',
        'DELETE FROM users WHERE id = 1', 'SELECT * FROM payments',
        'SELECT reset_password_token FROM users', 'DELETE FROM user_saved_auctions', 'SELECT * FROM auctionhub_admins', 'DROP TABLE auctionhub_refresh_tokens',
        'DELETE FROM auctionhub_registrations', 'DROP TABLE auctionhub_registrations']) {
        await assert.rejects(appConn.query(sql), (e) => /DENIED/.test(e.code), sql);
      }
    } finally { await appConn.end(); }
  });

  test('existing users, payments and saved auctions are byte-for-byte unchanged after all of the above', async () => {
    assert.deepEqual(await fingerprintExisting(), usersFingerprint);
    assert.equal(await checksum('payments'), paymentsChecksum);
    assert.equal(await checksum('user_saved_auctions'), savedChecksum);
    const newRows = await all('SELECT role, account_type FROM users WHERE id > ?', [LAST_EXISTING_ID]);
    assert.equal((await one('SELECT COUNT(*) n FROM auctionhub_registrations r JOIN users u ON u.id = r.user_id WHERE u.id <= ?', [LAST_EXISTING_ID])).n, 0, 'no existing account was marked as registered here');
    assert.deepEqual(newRows, [{ role: 'USER', account_type: 'FREE' }], 'exactly one new account was created');
  });

  // ================================================================= admin sign-in and admin Add/Edit
  test('first Super Admin setup on real MySQL: five submissions at once create ONE account, then it is closed; users untouched', async () => {
    const users = (await one('SELECT COUNT(*) n FROM users')).n; const key = process.env.ADMIN_SETUP_KEY; const pw = 'Harbour-Lights-2027';
    const open = async (k) => (await request(app).get('/api/admin/auth/setup').set('X-Admin-Setup-Key', k)).body.data.open;
    assert.equal(await open('x'.repeat(43)), false); assert.equal(await open(key), true);
    const submit = async (n) => { const c = jar(); const t = await c.csrf('/api/admin/auth/csrf');
      return request(app).post('/api/admin/auth/setup').set('Origin', ORIGIN).set('X-CSRF-Token', t).set('X-Admin-Setup-Key', key).set('Cookie', [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '))
        .send({ fullName: 'First Owner', email: `first${n}@example.invalid`, password: pw, confirmPassword: pw }); };
    const res = await Promise.all([1, 2, 3, 4, 5].map(submit));
    assert.deepEqual(res.map((x) => x.status).sort(), [201, 403, 403, 403, 403], JSON.stringify(res.map((x) => x.body)));
    const rows = await all('SELECT email, role, status, must_change_password m, LEFT(password_hash, 7) h, created_by c FROM auctionhub_admins');
    const { email } = res.find((x) => x.status === 201).body.data.admin;
    assert.deepEqual(rows, [{ email, role: 'SUPER_ADMIN', status: 'ACTIVE', m: 0, h: '$2a$12$', c: null }]);
    assert.equal(await open(key), false); assert.equal((await submit(6)).body.code, 'ADMIN_SETUP_CLOSED');
    const c = jar(); const t = await c.csrf('/api/admin/auth/csrf'); const login = await c.send('post', '/api/admin/auth/login', { email, password: pw }, { token: t });
    assert.equal(login.status, 200, JSON.stringify(login.body)); assert.equal((await c.send('get', '/api/admin/dashboard')).status, 200);
    await root.query('UPDATE auctionhub_admins SET status = ? WHERE email = ?', ['DISABLED', email]); assert.equal(await open(key), false, 'still closed when that admin is disabled');
    assert.equal((await one('SELECT COUNT(*) n FROM users')).n, users);
    await root.query('DELETE FROM auctionhub_admins'); // test server only: the next tests provision their own accounts
  });

  describe('admin panel', () => {
    let admin; let viewer; let recovery;

    before(async () => {
      const { readAdminAuthConfig } = await import('../src/adminAuth/adminAuth.config.js');
      const { checkAdminAuthPrerequisites } = await import('../src/adminAuth/prerequisites.js');
      const { getAdminPool } = await import('../src/adminAuth/adminDb.js');
      const { createAdminRepository } = await import('../src/adminAuth/adminAuth.repository.js');
      const { buildProvisioningPlan, runProvisioning } = await import('../src/adminAuth/provisioning.js');
      const cfg = readAdminAuthConfig();
      const provision = async (args) => {
        const plan = await buildProvisioningPlan(args, cfg);
        const out = await runProvisioning({ plan, execute: true, repo: createAdminRepository(() => getAdminPool(cfg)),
          checkPrerequisites: () => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }) });
        assert.equal(out.executed, true, JSON.stringify(out.missing));
        return { email: plan.record.email, temp: plan.secrets.tempPassword };
      };
      admin = await provision({ email: 'owner@example.invalid', fullName: 'Owner Admin', role: 'SUPER_ADMIN', activate: true });
      viewer = await provision({ email: 'viewer@example.invalid', fullName: 'Read Only', role: 'VIEWER', activate: true });
      // Same wiring as scripts/provision-admin.js --reset-password / --unlock.
      const { runRecovery } = await import('../src/adminAuth/provisioning.js');
      const repo = createAdminRepository(() => getAdminPool(cfg));
      recovery = {
        provision, repo, lockout: cfg.lockout,
        run: (action, email) => runRecovery({ action, email, execute: true, cfg, repo,
          checkPrerequisites: () => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }) }),
      };
    });

    const adminSignIn = async ({ email }, password) => {
      const c = jar(); const token = await c.csrf('/api/admin/auth/csrf');
      const res = await c.send('post', '/api/admin/auth/login', { email, password }, { token });
      return { c, token, res };
    };

    let A; // signed-in SUPER_ADMIN after the forced password change
    const NEW_ADMIN_PW = 'Admin-Harbour-Lights-2027';

    test('admin sign-in on auctionhub_admins: temporary password → forced change → panel opens', async () => {
      assert.equal((await request(app).get('/api/admin/auth/status')).body.data.available, true);
      const { c, token, res } = await adminSignIn(admin, admin.temp);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.data.mustChangePassword, true);
      assert.match(res.headers['set-cookie'].find((s) => s.startsWith('ah_admin=')), /HttpOnly.*|Path=\/api\/admin/);
      assert.equal((await c.send('get', '/api/admin/dashboard')).body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
      const changed = await c.send('post', '/api/admin/auth/change-password', { currentPassword: admin.temp, password: NEW_ADMIN_PW, confirmPassword: NEW_ADMIN_PW }, { token });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      const dash = await c.send('get', '/api/admin/dashboard');
      assert.equal(dash.status, 200, JSON.stringify(dash.body));
      const session = await c.send('get', '/api/admin/session');
      assert.equal(session.body.data.features.writes, true, JSON.stringify(session.body.data.features));
      assert.equal(session.body.data.features.delete, false);
      A = { c, token };
    });

    test('admin and public sign-in stay separate', async () => {
      const { at } = await signIn(EXISTING.legacy.email, EXISTING.legacy.password);
      assert.equal((await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${at}`)).status, 401, 'public token is not an admin session');
      assert.equal((await A.c.send('get', '/api/me/profile')).status, 401, 'admin cookie is not a public session');
      assert.equal((await signIn('owner@example.invalid', NEW_ADMIN_PW)).res.status, 401, 'admin credentials do not work on the public site');
      assert.equal((await adminSignIn({ email: EXISTING.otherAdmin.email }, EXISTING.otherAdmin.password)).res.status, 401, 'users.role=ADMIN is not an admin here');
    });

    test('Add → Edit → Publish → Unpublish an auction in MySQL; the public site follows', async () => {
      const add = await A.c.send('post', '/api/admin/auctions', {
        title: 'IT Admin-added villa', bankName: 'Canara Bank', city: 'Coimbatore', propertyType: 'Independent House',
        reservePrice: '4,200,000', auctionDate: '2027-06-15T11:00', imageUrl: '/uploads/it-villa.jpg', noticeUrl: '/uploads/it-villa.pdf',
      }, { token: A.token });
      assert.equal(add.status, 201, JSON.stringify(add.body));
      const id = add.body.data.id;
      let row = await one('SELECT title, CAST(is_active AS UNSIGNED) a, created_by_email e, reserve_price p FROM auctions WHERE id = ?', [id]);
      assert.deepEqual(row, { title: 'IT Admin-added villa', a: 0, e: 'owner@example.invalid', p: '4200000.00' });
      assert.equal((await request(app).get(`/api/auctions/${id}`)).status, 404, 'unlisted: not public');

      const rec = async () => (await A.c.send('get', `/api/admin/auctions/${id}/record`)).body.data.version;
      const edit = await A.c.send('patch', `/api/admin/auctions/${id}`, { version: await rec(), changes: { title: 'IT Admin-edited villa' } }, { token: A.token });
      assert.equal(edit.status, 200, JSON.stringify(edit.body));
      const stale = await A.c.send('patch', `/api/admin/auctions/${id}`, { version: '2000-01-01 00:00:00', changes: { title: 'IT Lost update' } }, { token: A.token });
      assert.equal(stale.status, 409);
      const pub = await A.c.send('patch', `/api/admin/auctions/${id}`, { version: await rec(), changes: { listed: true } }, { token: A.token });
      assert.equal(pub.status, 200, JSON.stringify(pub.body));
      const live = await request(app).get(`/api/auctions/${id}`);
      assert.equal(live.status, 200); assert.equal(live.body.data.title, 'IT Admin-edited villa');
      const unpub = await A.c.send('patch', `/api/admin/auctions/${id}`, { version: await rec(), changes: { listed: false } }, { token: A.token });
      assert.equal(unpub.status, 200);
      assert.equal((await request(app).get(`/api/auctions/${id}`)).status, 404);
      row = await one('SELECT title, CAST(is_active AS UNSIGNED) a FROM auctions WHERE id = ?', [id]);
      assert.deepEqual(row, { title: 'IT Admin-edited villa', a: 0 });

      // Images and notices.
      assert.equal((await A.c.send('post', `/api/admin/auctions/${id}/images`, { url: '/uploads/it-villa-2.jpg' }, { token: A.token })).status, 201);
      assert.equal((await A.c.send('post', `/api/admin/auctions/${id}/notices`, { url: '/uploads/it-villa-2.pdf' }, { token: A.token })).status, 201);
      const swap = await A.c.send('patch', `/api/admin/auctions/${id}/images`, { from: '/uploads/it-villa-2.jpg', to: '/uploads/it-villa-3.jpg' }, { token: A.token });
      assert.equal(swap.status, 200, JSON.stringify(swap.body));
      const imgs = (await all('SELECT image_url u FROM auction_images WHERE auction_id = ?', [id])).map((r) => r.u);
      assert.ok(imgs.includes('/uploads/it-villa-3.jpg') && !imgs.includes('/uploads/it-villa-2.jpg'), JSON.stringify(imgs));
      assert.equal((await one('SELECT COUNT(*) n FROM auction_notices WHERE auction_id = ? AND notice_url = ?', [id, '/uploads/it-villa-2.pdf'])).n, 1);

      // Delete is permanently off, at every layer.
      for (const m of ['delete', 'put']) assert.equal((await A.c.send(m, `/api/admin/auctions/${id}`, {}, { token: A.token })).status, 405);
      assert.equal((await one('SELECT COUNT(*) n FROM auctions WHERE id = ?', [id])).n, 1);
      const w = await mysql.createConnection({ host: HOST, port: PORT, database: DB, user: ACCOUNTS.writer.user, password: ACCOUNTS.writer.password,
        serverPublicKey: await readFile(path.join(TESTDB_HOME, 'data', 'public_key.pem'), 'utf8') });
      try {
        for (const sql of [`DELETE FROM auctions WHERE id = ${Number(id)}`, 'DELETE FROM blogs', 'SELECT * FROM users', 'SELECT * FROM payments']) {
          await assert.rejects(w.query(sql), (e) => /DENIED/.test(e.code), sql);
        }
      } finally { await w.end(); }
    });

    test('Add and Edit a blog post in MySQL', async () => {
      const add = await A.c.send('post', '/api/admin/blogs', { title: 'IT How bank auctions work', content: 'Step one.\nStep two.', category: 'Guides' }, { token: A.token });
      assert.equal(add.status, 201, JSON.stringify(add.body));
      const id = add.body.data.id;
      const version = (await A.c.send('get', `/api/admin/blogs/${id}`)).body.data.version;
      const edit = await A.c.send('patch', `/api/admin/blogs/${id}`, { version, changes: { title: 'IT How bank auctions work (2027)', isFeatured: true } }, { token: A.token });
      assert.equal(edit.status, 200, JSON.stringify(edit.body));
      assert.deepEqual(await one('SELECT title, CAST(is_featured AS UNSIGNED) f FROM blogs WHERE id = ?', [id]), { title: 'IT How bank auctions work (2027)', f: 1 });
    });

    test('a VIEWER admin can read but not write', async () => {
      const { c, token } = await adminSignIn(viewer, viewer.temp);
      await c.send('post', '/api/admin/auth/change-password', { currentPassword: viewer.temp, password: 'Viewer-Harbour-Lights-1', confirmPassword: 'Viewer-Harbour-Lights-1' }, { token });
      assert.equal((await c.send('get', '/api/admin/dashboard')).status, 200);
      const w = await c.send('post', '/api/admin/blogs', { title: 'IT Not allowed', content: 'x' }, { token });
      assert.equal(w.status, 403); assert.equal(w.body.code, 'ADMIN_WRITE_FORBIDDEN');
    });

    test('command-line recovery on real MySQL: --unlock clears a lock-out; --reset-password forces a new password and signs out', async () => {
      const acct = await recovery.provision({ email: 'recover@example.invalid', fullName: 'Recovery Check', role: 'ADMIN', activate: true });
      const { id } = await one('SELECT id FROM auctionhub_admins WHERE email = ?', [acct.email]);
      for (let i = 0; i < recovery.lockout.maxFailures; i += 1) await recovery.repo.recordFailure(id, recovery.lockout); // the server's own lock-out SQL
      const row = () => one('SELECT role, status, must_change_password m, failed_login_count f, locked_until IS NOT NULL l, session_version v, password_hash h FROM auctionhub_admins WHERE id = ?', [id]);
      const locked = await row();
      assert.equal(locked.l, 1);
      assert.equal((await adminSignIn(acct, acct.temp)).res.status, 423, 'locked: the right password is refused');

      assert.equal((await recovery.run('unlock', acct.email)).executed, true);
      const unlocked = await row();
      assert.deepEqual({ f: unlocked.f, l: unlocked.l, h: unlocked.h, v: unlocked.v }, { f: 0, l: 0, h: locked.h, v: locked.v }, 'unlock changes only the lock');
      const first = await adminSignIn(acct, acct.temp);
      assert.equal(first.res.status, 200, JSON.stringify(first.res.body));
      assert.equal((await first.c.send('get', '/api/admin/auth/session')).status, 200);

      const reset = await recovery.run('reset-password', acct.email);
      assert.equal(reset.executed, true);
      const after = await row();
      assert.deepEqual({ role: after.role, status: after.status, m: after.m, f: after.f, l: after.l }, { role: 'ADMIN', status: 'ACTIVE', m: 1, f: 0, l: 0 });
      assert.equal(after.v, unlocked.v + 1, 'every session ended');
      assert.notEqual(after.h, unlocked.h); assert.match(after.h, /^\$2a\$12\$/);
      assert.equal((await first.c.send('get', '/api/admin/auth/session')).status, 401, 'the session from before the reset is refused');
      assert.equal((await adminSignIn(acct, acct.temp)).res.status, 401, 'the old password no longer works');
      const next = await adminSignIn(acct, reset.secrets.tempPassword);
      assert.equal(next.res.status, 200, JSON.stringify(next.res.body));
      assert.equal(next.res.body.data.mustChangePassword, true, 'must choose a new password first');
      assert.equal((await next.c.send('get', '/api/admin/dashboard')).body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
    });

    test('admin logout ends the session', async () => {
      assert.equal((await A.c.send('post', '/api/admin/auth/logout', {}, { token: A.token })).status, 204);
      assert.equal((await A.c.send('get', '/api/admin/dashboard')).status, 401);
    });

    test('after all admin writes: existing users and payments still unchanged', async () => {
      assert.deepEqual(await fingerprintExisting(), usersFingerprint);
      assert.equal(await checksum('payments'), paymentsChecksum);
    });
  });
});
