/**
 * SEPARATE LOCAL TEST DATABASE for the admin Add/Edit tests. Never touches aquection_db.
 *
 *   node scripts/testdb.mjs init     create the data directory (once)
 *   node scripts/testdb.mjs start    start a private mysqld on 127.0.0.1:33306 (background)
 *   node scripts/testdb.mjs reset    (re)create `auctionhub_test` from tests/fixtures/aquection-structure.sql,
 *                                    add synthetic rows, and (re)create the writer account with the grants from
 *                                    docs/sql/auctionhub_writer.grants.sql (database name swapped)
 *   node scripts/testdb.mjs status | stop
 *   npm run testdb:up                init + start + reset
 *
 * Safety:
 *  - Host, port and database are constants below. This script never reads backend/.env, so it cannot reach the
 *    SSH tunnel or the shared database. Every root connection asserts 127.0.0.1:33306 before running anything.
 *  - mysqld listens on 127.0.0.1 only. Root has no password (local throwaway server, loopback only).
 *  - MySQL binaries: the official 8.0.46 ZIP (same version as production), in ~/.auctionhub-testdb or
 *    AUCTIONHUB_TESTDB_HOME. The writer's random password is kept in <home>/writer.json for the tests.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

export const TEST_DB = Object.freeze({ host: '127.0.0.1', port: 33306, database: 'auctionhub_test', writerUser: 'auctionhub_writer', readUser: 'auctionhub_ro', adminReadUser: 'auctionhub_admin_ro' });
export const TESTDB_HOME = process.env.AUCTIONHUB_TESTDB_HOME ?? path.join(os.homedir(), '.auctionhub-testdb');
export const WRITER_FILE = path.join(TESTDB_HOME, 'writer.json');

const here = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(here, '..');
const BASE = path.join(TESTDB_HOME, 'mysql-8.0.46-winx64');
const MYSQLD = path.join(BASE, 'bin', process.platform === 'win32' ? 'mysqld.exe' : 'mysqld');
const DATA = path.join(TESTDB_HOME, 'data');
const INI = path.join(TESTDB_HOME, 'my.ini');
const slash = (p) => p.replace(/\\/g, '/');

async function rootConnection(database) {
  const cfg = { host: TEST_DB.host, port: TEST_DB.port, user: 'root', password: '', multipleStatements: true, database, connectTimeout: 3000 };
  if (cfg.host !== '127.0.0.1' || cfg.port !== 33306) throw new Error('Refusing: the test database must be 127.0.0.1:33306.');
  return mysql.createConnection(cfg);
}

async function init() {
  if (!existsSync(MYSQLD)) throw new Error(`MySQL binaries not found at ${BASE}. Unzip mysql-8.0.46-winx64.zip there.`);
  await writeFile(INI, [
    '[mysqld]', `basedir=${slash(BASE)}`, `datadir=${slash(DATA)}`, `port=${TEST_DB.port}`, 'bind-address=127.0.0.1',
    'mysqlx=0', 'skip-log-bin', `log-error=${slash(path.join(TESTDB_HOME, 'mysqld.err'))}`, '',
  ].join('\n'));
  if (existsSync(DATA)) { console.log('Data directory already exists.'); return; }
  const r = spawnSync(MYSQLD, [`--defaults-file=${INI}`, '--initialize-insecure'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('mysqld --initialize-insecure failed (see mysqld.err).');
  console.log('Initialised.');
}

export async function isUp() {
  try { const c = await rootConnection(); await c.end(); return true; } catch { return false; }
}

async function start() {
  if (await isUp()) { console.log(`Already running on ${TEST_DB.host}:${TEST_DB.port}.`); return; }
  const child = spawn(MYSQLD, [`--defaults-file=${INI}`], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  await writeFile(path.join(TESTDB_HOME, 'mysqld.pid.txt'), String(child.pid));
  for (let i = 0; i < 60; i += 1) {
    if (await isUp()) { console.log(`Started (pid ${child.pid}) on ${TEST_DB.host}:${TEST_DB.port}.`); return; }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('mysqld did not start within 30 s (see mysqld.err).');
}

/** A DBA grant file, applied to the local database: comments and CREATE USER dropped, database name swapped. */
export async function grantStatements(database = TEST_DB.database, file = 'auctionhub_writer.grants.sql') {
  const sql = await readFile(path.join(BACKEND, 'docs', 'sql', file), 'utf8');
  return sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
    .split(';').map((s) => s.trim()).filter((s) => s && !/^CREATE USER/i.test(s))
    .map((s) => s.replaceAll('`aquection_db`', `\`${database}\``));
}

const SEED = `
INSERT INTO auctions (id, property_id, title, bank_name, city_name, property_type, reserve_price, emd_amount, bid_increment,
  auction_date, auction_end_date, emd_last_date, is_active, image_url, notice_url, description, created_at, updated_at, created_by_email)
VALUES
 (1, 'TEST00000000001', 'TEST Listed flat', 'Test Bank', 'Chennai', 'Residential Flat', 2500000.00, 250000.00, 10000.00,
  '2027-02-10 11:00:00', '2027-02-10 13:00:00', '2027-02-09 17:00:00', b'1', '/uploads/test-a.jpg', '/uploads/test-a-notice.pdf',
  'Synthetic test row', '2026-12-01 10:00:00.000000', '2026-12-01 10:00:00.000000', 'seed@example.invalid'),
 (2, 'TEST00000000002', 'TEST Unlisted plot', 'Test Bank', 'Madurai', 'Plot', 900000.00, NULL, NULL,
  '2027-03-01 11:00:00', NULL, NULL, b'0', NULL, NULL, NULL, '2026-12-02 10:00:00.000000', '2026-12-02 10:00:00.000000', 'seed@example.invalid');
INSERT INTO auction_images (auction_id, image_url) VALUES (1, '/uploads/test-a.jpg');
INSERT INTO auction_notices (auction_id, notice_url) VALUES (1, '/uploads/test-a-notice.pdf');
INSERT INTO blogs (id, title, content, is_featured, author, category, created_at) VALUES
 (1, 'TEST blog post', 'Synthetic content for tests.', b'0', 'Test author', 'Guides', '2026-12-01 09:00:00.000000');
INSERT INTO users (id, email, password_hash, blocked, copy_count) VALUES (1, 'synthetic.user@example.invalid', 'not-a-hash', b'0', 0);
`;

/**
 * Test files run in parallel and share this one database: each persistence suite holds this lock (a MySQL named lock
 * on its own root connection) from its reset() until it ends, so suites take turns. Returns the release function.
 */
export async function exclusive(timeoutSeconds = 600) {
  const conn = await rootConnection();
  const [[{ ok }]] = await conn.query("SELECT GET_LOCK('auctionhub_testdb_suite', ?) AS ok", [timeoutSeconds]);
  if (Number(ok) !== 1) { await conn.end(); throw new Error('Timed out waiting for the local test database.'); }
  return async () => { await conn.query("DO RELEASE_LOCK('auctionhub_testdb_suite')").catch(() => {}); await conn.end(); };
}

export async function reset() {
  const root = await rootConnection();
  try {
    const db = TEST_DB.database;
    if (db !== 'auctionhub_test') throw new Error('Refusing: unexpected database name.');
    await root.query(`DROP DATABASE IF EXISTS \`${db}\`; CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; USE \`${db}\`;`);
    await root.query(await readFile(path.join(BACKEND, 'tests', 'fixtures', 'aquection-structure.sql'), 'utf8'));
    await root.query(SEED);
    // This site's payment tables (empty): the admin read account's grant file names them.
    for (const m of ['004_auctionhub_payments', '007_auctionhub_payment_mode_refunds']) await root.query(await readFile(path.join(BACKEND, 'migrations', `${m}.up.sql`), 'utf8'));
    const password = randomBytes(24).toString('base64url');
    await root.query(`DROP USER IF EXISTS '${TEST_DB.writerUser}'@'localhost'`);
    await root.query(`CREATE USER '${TEST_DB.writerUser}'@'localhost' IDENTIFIED BY ?`, [password]);
    for (const stmt of await grantStatements(db)) await root.query(stmt);
    // The public read account from docs/dba-requirements.md §2.1: SELECT on the 4 public tables, nothing else.
    const readPassword = randomBytes(24).toString('base64url');
    await root.query(`DROP USER IF EXISTS '${TEST_DB.readUser}'@'localhost'`);
    await root.query(`CREATE USER '${TEST_DB.readUser}'@'localhost' IDENTIFIED BY ?`, [readPassword]);
    for (const t of ['auctions', 'auction_images', 'auction_notices', 'blogs']) {
      await root.query(`GRANT SELECT ON \`${db}\`.\`${t}\` TO '${TEST_DB.readUser}'@'localhost'`);
    }
    // The admin account-data read account, from its exact DBA file (docs/sql/auctionhub_admin_ro.grants.sql).
    const adminReadPassword = randomBytes(24).toString('base64url');
    await root.query(`DROP USER IF EXISTS '${TEST_DB.adminReadUser}'@'localhost'`);
    await root.query(`CREATE USER '${TEST_DB.adminReadUser}'@'localhost' IDENTIFIED BY ?`, [adminReadPassword]);
    for (const stmt of await grantStatements(db, 'auctionhub_admin_ro.grants.sql')) await root.query(stmt);
    await writeFile(WRITER_FILE, JSON.stringify({ ...TEST_DB, user: TEST_DB.writerUser, password, readPassword, adminReadPassword }, null, 2));
    console.log(`Reset ${db}: structure from production DDL, synthetic rows, writer account with the DBA grants, read-only auctionhub_ro and auctionhub_admin_ro.`);
  } finally { await root.end(); }
}

async function stop() {
  if (!(await isUp())) { console.log('Not running.'); return; }
  const root = await rootConnection();
  await root.query('SHUTDOWN').catch(() => {});
  await root.end().catch(() => {});
  console.log('Stopped.');
}

const commands = { init, start, reset, stop, status: async () => console.log(await isUp() ? 'running' : 'stopped'), up: async () => { await mkdir(TESTDB_HOME, { recursive: true }); await init(); await start(); await reset(); } };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = commands[process.argv[2]];
  if (!cmd) { console.log(`Usage: node scripts/testdb.mjs ${Object.keys(commands).join('|')}`); process.exit(1); }
  cmd().catch((e) => { console.error(e.message); process.exit(1); });
}
