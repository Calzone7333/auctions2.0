// The admin account-data read account (src/admin/adminReadDb.js): configuration and SHOW GRANTS checks. No database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readAdminReadConfig, findAdminReadGrantProblems, createAccountQuery } from '../src/admin/adminReadDb.js';

const DB = 'aquection_db';
const U = "TO `auctionhub_admin_ro`@`localhost`";
const base = { DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_NAME: DB, DB_USER: 'auctionhub_ro', DB_SERVER_PUBLIC_KEY: '/keys/mysql.pem' };

/** The grant lines MySQL would show for docs/sql/auctionhub_admin_ro.grants.sql. */
async function proposedGrantLines() {
  const sql = (await readFile(new URL('../docs/sql/auctionhub_admin_ro.grants.sql', import.meta.url), 'utf8'))
    .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  return [`GRANT USAGE ON *.* ${U}`, ...sql.split(';').map((x) => x.trim().replace(/\s+/g, ' ')).filter((x) => x.startsWith('GRANT'))
    .map((x) => x.replace(/ TO '.*$/, ` ${U}`))];
}

describe('admin read account: configuration', () => {
  test('unset → not configured, no problems (pages keep the main read pool)', () => {
    const c = readAdminReadConfig(base);
    assert.equal(c.configured, false);
    assert.deepEqual(c.problems, []);
  });
  test('hado, root and accounts used by other pools are refused; a key or CA is required', () => {
    assert.match(readAdminReadConfig({ ...base, ADMIN_READ_DB_USER: 'hado', ADMIN_READ_DB_PASSWORD: 'x' }).problems.join(), /may not be used/);
    assert.match(readAdminReadConfig({ ...base, ADMIN_READ_DB_USER: 'auctionhub_ro', ADMIN_READ_DB_PASSWORD: 'x' }).problems.join(), /DB_USER/);
    assert.match(readAdminReadConfig({ ...base, AUTH_DB_USER: 'a', ADMIN_READ_DB_USER: 'a', ADMIN_READ_DB_PASSWORD: 'x' }).problems.join(), /AUTH_DB_USER/);
    const { DB_SERVER_PUBLIC_KEY, ...noKey } = base;
    assert.match(readAdminReadConfig({ ...noKey, ADMIN_READ_DB_USER: 'auctionhub_admin_ro', ADMIN_READ_DB_PASSWORD: 'x' }).problems.join(), /PUBLIC_KEY/);
    assert.deepEqual(readAdminReadConfig({ ...base, ADMIN_READ_DB_USER: 'auctionhub_admin_ro', ADMIN_READ_DB_PASSWORD: 'x' }).problems, []);
  });
  test('unconfigured → the fallback query is used unchanged; configured but unsafe → 503 ADMIN_DATA_UNAVAILABLE', async () => {
    const fallback = async () => [{ n: 1 }];
    assert.equal(createAccountQuery({ cfg: readAdminReadConfig(base), fallback }), fallback);
    const q = createAccountQuery({ cfg: { configured: true, problems: [] }, fallback, check: async () => ['has DELETE on payments'], getPool: () => { throw new Error('must not connect'); } });
    await assert.rejects(q('SELECT 1'), (e) => e.status === 503 && e.code === 'ADMIN_DATA_UNAVAILABLE');
  });
});

describe('admin read account: SHOW GRANTS', () => {
  test('the proposed DBA file passes exactly', async () => {
    assert.deepEqual(findAdminReadGrantProblems(await proposedGrantLines(), DB), []);
  });
  test('anything broader is refused', () => {
    const cases = {
      [`GRANT SELECT ON \`${DB}\`.\`payments\` ${U}`]: /every column of payments/,
      [`GRANT SELECT (\`id\`, \`customer_email\`) ON \`${DB}\`.\`payments\` ${U}`]: /payments\.customer_email/,
      [`GRANT SELECT (\`id\`, \`password_hash\`) ON \`${DB}\`.\`users\` ${U}`]: /users\.password_hash/,
      [`GRANT SELECT (\`id\`), UPDATE (\`status\`) ON \`${DB}\`.\`payments\` ${U}`]: /UPDATE on payments/,
      [`GRANT DELETE ON \`${DB}\`.\`user_saved_auctions\` ${U}`]: /DELETE/,
      [`GRANT SELECT ON \`${DB}\`.\`auctionhub_admins\` ${U}`]: /auctionhub_admins/,
      [`GRANT SELECT ON \`${DB}\`.* ${U}`]: /schema-wide/,
      [`GRANT SELECT ON *.* ${U}`]: /server-wide/,
      [`GRANT SELECT (\`id\`) ON \`other_db\`.\`users\` ${U}`]: /another database/,
      [`GRANT SELECT (\`id\`) ON \`${DB}\`.\`users\` ${U} WITH GRANT OPTION`]: /grant privileges/,
      [`GRANT \`some_role\`@\`%\` ${U}`]: /role or proxy/,
    };
    for (const [line, re] of Object.entries(cases)) assert.match(findAdminReadGrantProblems([`GRANT USAGE ON *.* ${U}`, line], DB).join(' | '), re, line);
  });
});
