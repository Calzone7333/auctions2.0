/**
 * TEMPORARY LOCAL DEVELOPMENT DATABASE: run the whole site (public sign-in, admin, pricing) on this computer
 * without touching the shared aquection_db. Owner decision 29 Dec 2026 (Phase 1: "Use a separate temporary local
 * test database for development testing only").
 *
 *   npm run devdb:up      (re)create `auctionhub_dev` on the local test server and write backend/.env.localdev
 *   npm run devdb:up -- --admin-setup
 *                         the same, but with NO admin account: prints the one-time /admin/setup link to try the form
 *   npm run dev:local     start the backend with backend/.env.localdev instead of backend/.env (port 5000)
 *   npm run devdb:down    drop `auctionhub_dev`, its accounts and backend/.env.localdev
 *
 * What it builds, the same way tests/integration.localdb.test.js does (already proven there):
 *   - the production table STRUCTURE (tests/fixtures/aquection-structure.sql) with SYNTHETIC rows only: a few auctions,
 *     a blog post and three "existing AuctionBank" members with Spring-style $2a$ bcrypt hashes;
 *   - the REAL migration files 001, 002, 004, 005, 006 and 007 (006 adds the four default plans; they are then published, as an admin would);
 *   - restricted accounts from the EXACT grant SQL the DBA will use (database and user names swapped):
 *     dba-requirements.md §2.1/§2.2, admin-auth.md §2, docs/sql/auctionhub_writer, _pricing, _pay and _admin_ro.grants.sql;
 *   - one SUPER_ADMIN through the real provisioning code (scripts/provision-admin.js); it must change its
 *     temporary password at first sign-in.
 *
 * Safety:
 *   - Host, port and database are constants: 127.0.0.1:33306, `auctionhub_dev`. Refuses anything else. Never reads
 *     backend/.env, so it cannot reach the SSH tunnel or aquection_db.
 *   - backend/.env.localdev is git-ignored (.env.*). It holds only random local passwords made here.
 *   - No Razorpay keys: payments stay OFF locally (PAYMENTS_ENABLED=false). Never copy keys from backend/.env.
 *   - Sign-in, admin and pricing switches are ON only in .env.localdev, for this throwaway database. backend/.env and
 *     .env.example keep every approval switch OFF.
 */
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { TESTDB_HOME, isUp } from './testdb.mjs';

export const DEV_DB = Object.freeze({ host: '127.0.0.1', port: 33306, database: 'auctionhub_dev' });
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(BACKEND, '.env.localdev');
const INFO_FILE = path.join(TESTDB_HOME, 'devdb.json');
const PUBLIC_KEY = path.join(TESTDB_HOME, 'data', 'public_key.pem');
const ACCOUNT_NAMES = { ro: 'dev_ro', auth: 'dev_auth_app', admin: 'dev_admin_app', writer: 'dev_writer', pay: 'dev_pay', adminRead: 'dev_admin_ro' };
const secret = () => randomBytes(24).toString('base64url');

async function rootConnection() {
  const cfg = { host: DEV_DB.host, port: DEV_DB.port, user: 'root', password: '', multipleStatements: true, connectTimeout: 3000 };
  if (cfg.host !== '127.0.0.1' || cfg.port !== 33306 || DEV_DB.database !== 'auctionhub_dev') throw new Error('Refusing: the dev database must be auctionhub_dev on 127.0.0.1:33306.');
  return mysql.createConnection(cfg);
}

/** Statements of the first ```sql block after `heading` in a markdown file (same rule as the integration test). */
async function sqlBlockAfter(file, heading) {
  const md = (await readFile(path.join(BACKEND, file), 'utf8')).replace(/\r\n/g, '\n');
  const from = md.indexOf(heading);
  if (from < 0) throw new Error(`${heading} not found in ${file}`);
  const inside = md.lastIndexOf('```sql\n', from) > md.lastIndexOf('\n```\n', from);
  const start = (inside ? md.lastIndexOf('```sql\n', from) : md.indexOf('```sql\n', from)) + 7;
  return md.slice(start, md.indexOf('\n```', start));
}
/** GRANT statements only, retargeted at the dev database and a dev account. */
const grantsFrom = (sql, docUser, user) => sql.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((s) => s.trim()).filter((s) => /^GRANT /i.test(s) && s.includes(`'${docUser}'@'localhost'`))
  .map((s) => s.replaceAll('`aquection_db`', `\`${DEV_DB.database}\``).replaceAll('aquection_db.', `${DEV_DB.database}.`)
    .replaceAll(`'${docUser}'@'localhost'`, `'${user}'@'localhost'`));

const springHash = async (pw) => (await bcrypt.hash(pw, 10)).replace(/^\$2b\$/, '$2a$');

/** Synthetic members shaped like the other application's rows. Passwords are random and local only. */
const MEMBERS = [
  { id: 1, email: 'free.member@example.invalid', name: 'Free Member', accountType: 'FREE', expiry: null, emailVerified: 1 },
  { id: 2, email: 'premium.member@example.invalid', name: 'Premium Member', accountType: 'PREMIUM', expiry: '2027-12-31 00:00:00.000000', emailVerified: 1 },
  { id: 3, email: 'unverified.member@example.invalid', name: 'Unverified Member', accountType: 'FREE', expiry: null, emailVerified: 0 },
];
const AUCTIONS = [
  ['DEV000000000001', 'DEV 2 BHK flat, Anna Nagar', 'Test Bank', 'Chennai', 'Residential Flat', 6500000, '2027-02-15 11:00:00'],
  ['DEV000000000002', 'DEV Independent house, Tambaram', 'Sample Bank', 'Chennai', 'Independent House', 8200000, '2027-02-20 11:00:00'],
  ['DEV000000000003', 'DEV Residential plot, Coimbatore', 'Test Bank', 'Coimbatore', 'Plot', 2100000, '2027-03-01 11:00:00'],
  ['DEV000000000004', 'DEV Shop, Madurai', 'Example Bank', 'Madurai', 'Commercial Shop', 3400000, '2027-03-05 11:00:00'],
  ['DEV000000000005', 'DEV Agricultural land, Salem', 'Sample Bank', 'Salem', 'Agricultural Land', 1500000, '2027-03-12 11:00:00'],
];

async function up({ adminSetup = false } = {}) {
  if (!(await isUp())) throw new Error('The local test server is not running. Run: npm run testdb:up');
  if (!existsSync(PUBLIC_KEY)) throw new Error(`Server public key not found at ${PUBLIC_KEY}.`);
  const root = await rootConnection();
  const db = DEV_DB.database;
  const accounts = Object.fromEntries(Object.entries(ACCOUNT_NAMES).map(([k, user]) => [k, { user, password: secret() }]));
  const members = MEMBERS.map((m) => ({ ...m, password: `Dev-${randomBytes(6).toString('base64url')}-1` }));
  try {
    const [[{ p }]] = await root.query('SELECT @@port AS p');
    if (Number(p) !== DEV_DB.port) throw new Error('Refusing: not the local test server.');

    // 1. Structure and synthetic data.
    await root.query(`DROP DATABASE IF EXISTS \`${db}\`; CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; USE \`${db}\`;`);
    await root.query(await readFile(path.join(BACKEND, 'tests', 'fixtures', 'aquection-structure.sql'), 'utf8'));
    const rows = [];
    for (const m of members) {
      rows.push([m.id, m.email, await springHash(m.password), m.name, null, 'USER', m.accountType, m.expiry, 0, 1, m.emailVerified,
        m.emailVerified ? null : '271828', 0, '2026-06-01 10:00:00.000000', '2026-06-01 10:00:00.000000']);
    }
    await root.query(`INSERT INTO users (id, email, password_hash, full_name, phone_number, role, account_type, plan_expiry_date,
      blocked, is_verified, is_email_verified, email_verification_token, copy_count, created_at, updated_at) VALUES ?`, [rows]);
    await root.query(`INSERT INTO auctions (property_id, title, bank_name, city_name, property_type, reserve_price, auction_date,
      is_active, description, created_at, updated_at, created_by_email) VALUES ?`,
    [AUCTIONS.map((a) => [...a, 1, 'Synthetic development row.', '2026-12-01 10:00:00.000000', '2026-12-01 10:00:00.000000', 'dev@example.invalid'])]);
    await root.query(`INSERT INTO blogs (title, content, is_featured, author, category, created_at) VALUES
      ('DEV How bank auctions work', 'Synthetic development content.', b'0', 'Dev author', 'Guides', '2026-12-01 09:00:00.000000')`);

    // 2. The real migrations (003, password reset, is not needed: it depends on email delivery).
    for (const f of ['001_auctionhub_auth', '002_auctionhub_admins', '004_auctionhub_payments', '005_auctionhub_pricing_plans', '006_auctionhub_default_plans', '007_auctionhub_payment_mode_refunds']) {
      await root.query(await readFile(path.join(BACKEND, 'migrations', `${f}.up.sql`), 'utf8'));
    }

    // 006 adds the plans hidden; publish them here as a SUPER_ADMIN would.
    await root.query('UPDATE auctionhub_pricing_plans SET is_enabled = 1, is_visible = 1');

    // 3. Restricted accounts from the documented grant SQL.
    const pricingGrants = await readFile(path.join(BACKEND, 'docs', 'sql', 'auctionhub_pricing.grants.sql'), 'utf8');
    const grants = [
      ...grantsFrom(await sqlBlockAfter('docs/dba-requirements.md', '### 2.1 `auctionhub_ro`'), 'auctionhub_ro', accounts.ro.user),
      ...grantsFrom(pricingGrants, 'auctionhub_ro', accounts.ro.user),
      ...grantsFrom(await sqlBlockAfter('docs/dba-requirements.md', '### 2.2 `auctionhub_app`'), 'auctionhub_app', accounts.auth.user),
      ...grantsFrom(await sqlBlockAfter('docs/admin-auth.md', "CREATE USER 'auctionhub_admin_app'"), 'auctionhub_admin_app', accounts.admin.user),
      ...grantsFrom(await readFile(path.join(BACKEND, 'docs', 'sql', 'auctionhub_writer.grants.sql'), 'utf8'), 'auctionhub_writer', accounts.writer.user),
      ...grantsFrom(pricingGrants, 'auctionhub_writer', accounts.writer.user),
      ...grantsFrom(await readFile(path.join(BACKEND, 'docs', 'sql', 'auctionhub_pay.grants.sql'), 'utf8'), 'auctionhub_pay', accounts.pay.user),
      ...grantsFrom(await readFile(path.join(BACKEND, 'docs', 'sql', 'auctionhub_admin_ro.grants.sql'), 'utf8'), 'auctionhub_admin_ro', accounts.adminRead.user),
    ];
    if (grants.length < 21) throw new Error(`Expected the documented grants, found ${grants.length}.`);
    for (const a of Object.values(accounts)) {
      await root.query(`DROP USER IF EXISTS '${a.user}'@'localhost'`);
      await root.query(`CREATE USER '${a.user}'@'localhost' IDENTIFIED BY ?`, [a.password]);
    }
    for (const g of grants) await root.query(g);
  } finally { await root.end(); }

  // 4. backend/.env.localdev
  const env = {
    NODE_ENV: 'development', PORT: '5000', CORS_ORIGIN: 'http://localhost:5173',
    DB_HOST: DEV_DB.host, DB_PORT: String(DEV_DB.port), DB_NAME: db, DB_USER: accounts.ro.user, DB_PASSWORD: accounts.ro.password,
    DB_READ_ONLY: 'true', DB_ALLOW_PRIVILEGED_USER: 'false', DB_SERVER_PUBLIC_KEY: PUBLIC_KEY,
    MEDIA_BASE_URL: 'https://www.madrasauction.com',
    AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: accounts.auth.user, AUTH_DB_PASSWORD: accounts.auth.password,
    AUTH_DB_SERVER_PUBLIC_KEY: PUBLIC_KEY, JWT_ACCESS_SECRET: secret() + secret(), AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
    ADMIN_AUTH_APPROVED: 'true', ADMIN_DB_USER: accounts.admin.user, ADMIN_DB_PASSWORD: accounts.admin.password, ADMIN_JWT_SECRET: secret() + secret(),
    ADMIN_PANEL_APPROVED: 'true', ADMIN_USER_DIRECTORY_APPROVED: 'false', ADMIN_WRITES_APPROVED: 'false', ADMIN_PRICING_WRITES_APPROVED: 'true',
    DB_WRITE_USER: accounts.writer.user, DB_WRITE_PASSWORD: accounts.writer.password, DB_WRITE_SERVER_PUBLIC_KEY: PUBLIC_KEY,
    ADMIN_READ_DB_USER: accounts.adminRead.user, ADMIN_READ_DB_PASSWORD: accounts.adminRead.password, ADMIN_READ_DB_SERVER_PUBLIC_KEY: PUBLIC_KEY,
    // To try test checkout, add your own RAZORPAY_TEST_* values and set PAYMENTS_ENABLED=true.
    PRICING_APPROVED: 'true', PAYMENTS_ENABLED: 'false', PAYMENTS_MODE: 'test', PAYMENTS_TEST_APPROVED: 'true', PAYMENTS_LIVE_APPROVED: 'false',
    PAY_DB_USER: accounts.pay.user, PAY_DB_PASSWORD: accounts.pay.password, PAY_DB_SERVER_PUBLIC_KEY: PUBLIC_KEY,
  };
  if (adminSetup) env.ADMIN_SETUP_KEY = randomBytes(32).toString('base64url');
  await writeFile(ENV_FILE, [
    '# GENERATED by `npm run devdb:up` for the TEMPORARY local database auctionhub_dev on 127.0.0.1:33306 only.',
    '# Never copy to a server. Random local passwords; no Razorpay keys (payments off). Removed by `npm run devdb:down`.',
    ...Object.entries(env).map(([k, v]) => `${k}=${v}`), '',
  ].join('\n'));

  // 5. One SUPER_ADMIN through the real provisioning code, with the dev admin account.
  const { readAdminAuthConfig } = await import('../src/adminAuth/adminAuth.config.js');
  const { checkAdminAuthPrerequisites } = await import('../src/adminAuth/prerequisites.js');
  const { getAdminPool, closeAdminDb } = await import('../src/adminAuth/adminDb.js');
  const { createAdminRepository } = await import('../src/adminAuth/adminAuth.repository.js');
  const { buildProvisioningPlan, runProvisioning } = await import('../src/adminAuth/provisioning.js');
  const cfg = readAdminAuthConfig(env);
  let admin = null;
  if (!adminSetup) try {
    const plan = await buildProvisioningPlan({ email: 'owner@example.invalid', fullName: 'Dev Owner', role: 'SUPER_ADMIN', activate: true }, cfg);
    const out = await runProvisioning({ plan, execute: true, repo: createAdminRepository(() => getAdminPool(cfg)),
      checkPrerequisites: () => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }) });
    if (!out.executed) throw new Error(`Admin not created: ${out.missing.map((m) => m.message).join('; ')}`);
    admin = { email: plan.record.email, temporaryPassword: plan.secrets.tempPassword };
  } finally { await closeAdminDb(); }

  const info = { database: `${DEV_DB.host}:${DEV_DB.port}/${db}`, accounts: Object.values(ACCOUNT_NAMES),
    members: members.map(({ email, password, accountType, emailVerified }) => ({ email, password, accountType, emailVerified: Boolean(emailVerified) })),
    admin };
  await writeFile(INFO_FILE, JSON.stringify(info, null, 2));
  console.log(`Created ${db} on ${DEV_DB.host}:${DEV_DB.port} and backend/.env.localdev.`);
  console.log(`Synthetic test sign-ins (this throwaway database only) are in ${INFO_FILE}.`);
  if (adminSetup) console.log(`No admin account yet. With the frontend running, open: http://localhost:5173/admin/setup#key=${env.ADMIN_SETUP_KEY}`);
  console.log('Next: stop the backend that uses backend/.env, then run: npm run dev:local');
}

async function down() {
  if (await isUp()) {
    const root = await rootConnection();
    try {
      await root.query(`DROP DATABASE IF EXISTS \`${DEV_DB.database}\``);
      for (const user of Object.values(ACCOUNT_NAMES)) await root.query(`DROP USER IF EXISTS '${user}'@'localhost'`);
    } finally { await root.end(); }
  }
  await rm(ENV_FILE, { force: true });
  await rm(INFO_FILE, { force: true });
  console.log(`Removed ${DEV_DB.database}, its accounts, backend/.env.localdev and ${INFO_FILE}.`);
}

const commands = { up, down };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = commands[process.argv[2]];
  if (!cmd) { console.log('Usage: node scripts/devdb.mjs up [--admin-setup] | down'); process.exit(1); }
  cmd({ adminSetup: process.argv.includes('--admin-setup') }).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
}
