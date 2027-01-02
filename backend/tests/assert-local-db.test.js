// The local-development guard (scripts/assert-local-db.mjs): pure checks, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localDbProblems } from '../scripts/assert-local-db.mjs';

const LOCAL = {
  NODE_ENV: 'development', DB_HOST: '127.0.0.1', DB_PORT: '33306', DB_NAME: 'aquection_db_local', DB_USER: 'ahl_ro',
  AUTH_DB_USER: 'ahl_auth_app', ADMIN_DB_USER: 'ahl_admin_app', ADMIN_READ_DB_USER: 'ahl_admin_ro', DB_WRITE_USER: 'ahl_writer',
  PAY_DB_USER: 'ahl_pay', DB_ALLOW_PRIVILEGED_USER: 'false', PAYMENTS_MODE: 'test',
};
// Any port other than the local test MySQL's stands for a tunnel or another server: the generic MySQL port by default,
// or TEST_NON_LOCAL_DB_PORT. No real server's port or account name belongs in this file.
const NON_LOCAL_PORT = process.env.TEST_NON_LOCAL_DB_PORT || '3306';

test('a local configuration passes', () => {
  assert.deepEqual(localDbProblems(LOCAL), []);
  assert.deepEqual(localDbProblems({ ...LOCAL, DB_HOST: 'localhost', DB_NAME: 'auctionhub_dev' }), []);
});

test('a production-through-tunnel configuration is refused for every reason', () => {
  const p = localDbProblems({ ...LOCAL, DB_PORT: NON_LOCAL_PORT, DB_NAME: 'aquection_db', DB_USER: 'root', DB_ALLOW_PRIVILEGED_USER: 'true' });
  assert.ok(p.some((x) => /DB_PORT/.test(x)));
  assert.ok(p.some((x) => /production database/.test(x)));
  assert.ok(p.some((x) => /DB_USER is a privileged/.test(x)));
  assert.ok(p.some((x) => /DB_ALLOW_PRIVILEGED_USER/.test(x)));
});

test('only restricted local accounts (ahl_* / dev_*) are accepted, for every pool; system accounts are named as privileged', () => {
  const DEV = { ...LOCAL, DB_NAME: 'auctionhub_dev', DB_USER: 'dev_ro', AUTH_DB_USER: 'dev_auth_app', ADMIN_DB_USER: 'dev_admin_app',
    ADMIN_READ_DB_USER: 'dev_admin_ro', DB_WRITE_USER: 'dev_writer', PAY_DB_USER: 'dev_pay' };
  assert.deepEqual(localDbProblems(DEV), [], 'the .env.localdev account names pass');
  for (const key of ['DB_USER', 'AUTH_DB_USER', 'ADMIN_DB_USER', 'ADMIN_READ_DB_USER', 'DB_WRITE_USER', 'PAY_DB_USER']) {
    for (const other of ['app_user', 'produser', 'admin', 'ahl', 'ahl-ro', 'xahl_ro', ' ahl_ro; DROP']) {
      assert.ok(localDbProblems({ ...LOCAL, [key]: other }).some((x) => x === `${key} is not a restricted local account (ahl_* or dev_*)`), `${key}=${other}`);
    }
    for (const sys of ['root', 'ROOT', 'debian-sys-maint', 'mysql.sys', 'mysql.session', 'mysql.infoschema']) {
      assert.ok(localDbProblems({ ...LOCAL, [key]: sys }).some((x) => x === `${key} is a privileged account`), `${key}=${sys}`);
    }
  }
  assert.ok(localDbProblems({ ...LOCAL, DB_USER: '' }).includes('DB_USER is not set'));
  assert.deepEqual(localDbProblems({ ...LOCAL, PAY_DB_USER: '' }), [], 'an unused optional pool may be left empty');
});

test('the guard names no real server account: it allow-lists local ones', () => {
  const src = readFileSync(new URL('../scripts/assert-local-db.mjs', import.meta.url), 'utf8');
  assert.match(src, /LOCAL_ACCOUNT = \/\^\(ahl\|dev\)_/);
  assert.doesNotMatch(src, /PRIVILEGED_USERS/);
});

test('remote hosts, production mode, live payments and root are refused', () => {
  assert.ok(localDbProblems({ ...LOCAL, DB_HOST: '10.0.0.5' }).some((x) => /DB_HOST/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, NODE_ENV: 'production' }).some((x) => /NODE_ENV/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, PAYMENTS_MODE: 'live' }).some((x) => /live/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, PAY_DB_USER: 'ROOT' }).some((x) => /PAY_DB_USER/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, DB_NAME: '' }).some((x) => /DB_NAME is not set/.test(x)));
});

test('a pool may not override its host, port or database to a non-local one', () => {
  assert.ok(localDbProblems({ ...LOCAL, AUTH_DB_HOST: 'db.example.com' }).some((x) => /AUTH_DB_HOST/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, PAY_DB_PORT: '3306' }).some((x) => /PAY_DB_PORT/.test(x)));
  assert.ok(localDbProblems({ ...LOCAL, ADMIN_DB_NAME: 'aquection_db' }).some((x) => /ADMIN_DB_NAME/.test(x)));
});

test('messages never contain a value from the environment', () => {
  const secretish = { ...LOCAL, DB_HOST: 'very-secret-host.example', DB_PORT: '12345', DB_NAME: 'aquection_db', DB_USER: 'root' };
  const text = localDbProblems(secretish).join(' ');
  for (const v of ['very-secret-host.example', '12345']) assert.ok(!text.includes(v));
});

test('every local development npm script runs the guard first and never loads backend/.env', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const name of ['dev', 'dev:localcopy', 'dev:local']) {
    assert.match(scripts[name], /^node --env-file=\.env\.local\w* scripts\/assert-local-db\.mjs && node --watch --env-file=\.env\.local\w* src\/server\.js$/, name);
    assert.doesNotMatch(scripts[name], /--env-file(-if-exists)?=\.env(\s|$)/, name);
  }
  assert.match(scripts.dev, /\.env\.localcopy/);
});

test('provision-admin refuses a non-local database outside the production server', () => {
  const src = readFileSync(new URL('../scripts/provision-admin.js', import.meta.url), 'utf8');
  assert.match(src, /localDbProblems\(\)/);
  assert.match(src, /process\.platform === 'win32'/);
  assert.doesNotMatch(src, /--env-file=\.env scripts/);
});
