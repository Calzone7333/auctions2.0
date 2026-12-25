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
};
const NEW_USER = { fullName: 'Kavya Raman', email: '  Kavya.New@Example.INVALID ', password: 'Monsoon-Harbour-27' };

describe('end-to-end on real MySQL (separate local database, actual app wiring)', { skip: available ? false : 'local test DB not running: npm run testdb:up' }, () => {
  let root; let app;
  let usersFingerprint; let paymentsChecksum; let savedChecksum;

  const one = async (sql, params) => (await root.query(sql, params))[0][0];
  const all = async (sql, params) => (await root.query(sql, params))[0];
  const fingerprintExisting = () => one(`SELECT COUNT(*) n, BIT_XOR(CRC32(CONCAT_WS('|', id, email, password_hash, IFNULL(full_name,'~'),
      IFNULL(phone_number,'~'), IFNULL(role,'~'), IFNULL(account_type,'~'), IFNULL(plan_expiry_date,'~'), CAST(blocked AS UNSIGNED),
      IFNULL(CAST(is_verified AS UNSIGNED),'~'), IFNULL(CAST(is_email_verified AS UNSIGNED),'~'), IFNULL(locked_until,'~'), IFNULL(updated_at,'~'),
      copy_count))) fp FROM users WHERE id <= 4`);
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
        k === 'blocked' ? 1 : 0, 1, 1, 3, '2026-01-15 10:00:00.000000', '2026-02-01 10:00:00.000000']);
    }
    await root.query(`INSERT INTO users (id, email, password_hash, full_name, phone_number, role, account_type, plan_expiry_date,
      blocked, is_verified, is_email_verified, copy_count, created_at, updated_at) VALUES ?`, [rows]);
    await root.query(`INSERT INTO auctions (id, property_id, title, bank_name, city_name, property_type, reserve_price, auction_date,
      is_active, description, bank_contact_details, created_at, updated_at, created_by_email) VALUES
      (1, 'IT0000000000001', 'IT Seeded flat', 'Test Bank', 'Chennai', 'Residential Flat', 2500000.00, '2027-05-10 11:00:00', b'1',
       'Synthetic', 'Branch manager, Test Bank', '2026-12-01 10:00:00.000000', '2026-12-01 10:00:00.000000', 'seed@example.invalid')`);
    await root.query(`INSERT INTO payments (id, amount, created_at, currency, description, order_id, status, user_id)
      VALUES (1, 99900, '2026-11-01 10:00:00.000000', 'INR', 'Premium Membership upgrade', 'order_IT0001', 'created', 1)`);
    await root.query('INSERT INTO user_saved_auctions (user_id, auction_id) VALUES (1, 1)');

    // 2. The real migration files.
    for (const f of ['001_auctionhub_auth.up.sql', '002_auctionhub_admins.up.sql']) {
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
      JWT_ACCESS_SECRET: secret() + secret(),
      ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: ACCOUNTS.admin.user, ADMIN_DB_PASSWORD: ACCOUNTS.admin.password,
      ADMIN_JWT_SECRET: secret() + secret(),
      ADMIN_PANEL_APPROVED: 'true', ADMIN_WRITES_APPROVED: 'true',
      DB_WRITE_USER: ACCOUNTS.writer.user, DB_WRITE_PASSWORD: ACCOUNTS.writer.password,
      DB_WRITE_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
      // The server's RSA key, pinned for every restricted account (config/dbTransport.js); same file the DBA would give.
      DB_SERVER_PUBLIC_KEY: path.join(TESTDB_HOME, 'data', 'public_key.pem'),
    });
    app = (await import('../src/app.js')).default;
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
    const res = await c.send('post', '/api/auth/login', { email, password }, { token });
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

  test('registration inserts ONE new row in the existing users table: USER, FREE, bcrypt $2a$12$, defaults set', async () => {
    const before = (await one('SELECT COUNT(*) n FROM users')).n;
    const c = jar(); const token = await c.csrf();
    const res = await c.send('post', '/api/auth/register', { ...NEW_USER, confirmPassword: NEW_USER.password }, { token });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.nextStep, 'LOGIN');
    assert.equal(res.body.data.email, 'kavya.new@example.invalid');
    assert.equal((await one('SELECT COUNT(*) n FROM users')).n, before + 1);
    const row = await one(`SELECT id, email, full_name, role, account_type, CAST(blocked AS UNSIGNED) blocked, copy_count,
      CAST(is_verified AS UNSIGNED) v, CAST(is_email_verified AS UNSIGNED) ev, failed_attempt, phone_number, password_hash, created_at
      FROM users WHERE email = 'kavya.new@example.invalid'`);
    assert.ok(row.id > 4, 'a new id, not an existing row');
    assert.deepEqual({ ...row, id: undefined, password_hash: undefined, created_at: undefined }, {
      id: undefined, email: 'kavya.new@example.invalid', full_name: 'Kavya Raman', role: 'USER', account_type: 'FREE', blocked: 0, copy_count: 0,
      v: 0, ev: 0, failed_attempt: 0, phone_number: null, password_hash: undefined, created_at: undefined,
    });
    assert.match(row.password_hash, /^\$2a\$12\$[./0-9A-Za-z]{53}$/);
    assert.notEqual(row.password_hash, NEW_USER.password);
    assert.ok(row.created_at);
  });

  test('duplicate email (any case, spaces) → 409 and no second row; invalid input → 400 and no row', async () => {
    const c = jar(); const token = await c.csrf();
    const dup = await c.send('post', '/api/auth/register', { ...NEW_USER, email: 'KAVYA.NEW@example.invalid', confirmPassword: NEW_USER.password }, { token });
    assert.equal(dup.status, 409); assert.equal(dup.body.code, 'ACCOUNT_EXISTS');
    const existing = await c.send('post', '/api/auth/register', { fullName: 'Someone Else', email: EXISTING.cost12.email, password: 'Fresh-Harbour-99', confirmPassword: 'Fresh-Harbour-99' }, { token });
    assert.equal(existing.status, 409, 'an existing member email is refused, the row is untouched');
    const short = await c.send('post', '/api/auth/register', { fullName: 'Short Pass', email: 'short@example.invalid', password: 'Short-1234', confirmPassword: 'Short-1234' }, { token });
    assert.equal(short.status, 400); assert.match(JSON.stringify(short.body.details), /at least 12/);
    const sneaky = await c.send('post', '/api/auth/register', { ...NEW_USER, email: 'sneaky@example.invalid', confirmPassword: NEW_USER.password, role: 'ADMIN' }, { token });
    assert.equal(sneaky.status, 400, 'role cannot be chosen');
    const noCsrf = await jar().send('post', '/api/auth/register', { ...NEW_USER, email: 'nocsrf@example.invalid', confirmPassword: NEW_USER.password });
    assert.equal(noCsrf.status, 403);
    assert.equal((await one("SELECT COUNT(*) n FROM users WHERE email IN ('kavya.new@example.invalid','short@example.invalid','sneaky@example.invalid','nocsrf@example.invalid')")).n, 1);
  });

  test('invalid credentials: wrong password and unknown email give the same 401; blocked member 403', async () => {
    const wrong = await signIn(EXISTING.legacy.email, 'Not-The-Password-1');
    const unknown = await signIn('nobody@example.invalid', 'Not-The-Password-1');
    for (const r of [wrong, unknown]) { assert.equal(r.res.status, 401); assert.equal(r.res.body.code, 'INVALID_CREDENTIALS'); }
    assert.equal(wrong.res.body.message, unknown.res.body.message);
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
    assert.equal(premium.accountType, 'PREMIUM');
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
    // A login-gated route over real auction data.
    assert.equal((await request(app).get('/api/auctions/1/full')).status, 401);
    assert.equal((await request(app).get('/api/auctions/1/full').set('Authorization', `Bearer ${at}`)).status, 200);
    // One session row in AuctionHub's own table; nothing written to users by signing in.
    const s = await one('SELECT COUNT(*) n FROM auctionhub_refresh_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = ?', ['kavya.new@example.invalid']);
    assert.equal(s.n, 1);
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
      for (const sql of ['UPDATE users SET full_name = full_name WHERE id = 1', 'DELETE FROM users WHERE id = 1', 'SELECT * FROM payments',
        'SELECT reset_password_token FROM users', 'DELETE FROM user_saved_auctions', 'SELECT * FROM auctionhub_admins', 'DROP TABLE auctionhub_refresh_tokens']) {
        await assert.rejects(appConn.query(sql), (e) => /DENIED/.test(e.code), sql);
      }
    } finally { await appConn.end(); }
  });

  test('existing users, payments and saved auctions are byte-for-byte unchanged after all of the above', async () => {
    assert.deepEqual(await fingerprintExisting(), usersFingerprint);
    assert.equal(await checksum('payments'), paymentsChecksum);
    assert.equal(await checksum('user_saved_auctions'), savedChecksum);
    const newRows = await all('SELECT role, account_type FROM users WHERE id > 4');
    assert.deepEqual(newRows, [{ role: 'USER', account_type: 'FREE' }], 'exactly one new account was created');
  });

  // ================================================================= admin sign-in and admin Add/Edit
  describe('admin panel', () => {
    let admin; let viewer;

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
