// Static checks on the PREPARED (not executed) migrations 001 and 003. Reads the .sql files only; no database.
// Minimum-change plan (25 Dec 2026): 001 creates ONE new table; nothing existing is changed; 003 is separate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REQUIRED_AUTH_TABLES, PASSWORD_RESET_TABLES } from '../src/auth/auth.config.js';

const read = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
const statements = (sql) => sql
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((s) => s.trim()).filter(Boolean);
const FORBIDDEN = ['ALTER', 'RENAME', 'TRUNCATE', 'INSERT', 'UPDATE\\s', 'DELETE\\s+FROM', 'REPLACE\\s+INTO', 'GRANT', 'REVOKE', 'CREATE\\s+USER', 'CREATE\\s+DATABASE', 'USE\\s'];

for (const [name, table, fk] of [['001_auctionhub_auth', 'auctionhub_refresh_tokens', 'fk_ahrt_user'], ['003_auctionhub_password_resets', 'auctionhub_password_resets', 'fk_ahpr_user']]) {
  const up = statements(read(`${name}.up.sql`));
  const down = statements(read(`${name}.down.sql`));

  test(`${name} UP is exactly one CREATE TABLE ${table}`, () => {
    assert.equal(up.length, 1);
    assert.match(up[0], new RegExp(`^CREATE TABLE IF NOT EXISTS ${table} \\(`));
    assert.match(up[0], new RegExp(`CONSTRAINT ${fk} FOREIGN KEY \\(user_id\\) REFERENCES users \\(id\\) ON DELETE CASCADE`));
  });

  test(`${name} UP changes nothing that exists (no ALTER/DROP/INSERT/UPDATE/DELETE/GRANT/CREATE USER)`, () => {
    const sql = up.join(';\n').replace(/ON DELETE CASCADE/g, '');
    for (const word of [...FORBIDDEN, 'DROP']) assert.equal(sql.match(new RegExp(`\\b${word}(?![A-Za-z_])`, "i")), null, word);
  });

  test(`${name} DOWN drops only ${table}`, () => {
    assert.deepEqual(down, [`DROP TABLE IF EXISTS ${table}`]);
  });
}

test('the app requires exactly the table migration 001 creates; password reset adds 003', () => {
  assert.deepEqual(REQUIRED_AUTH_TABLES, ['auctionhub_refresh_tokens']);
  assert.deepEqual(PASSWORD_RESET_TABLES, ['auctionhub_password_resets']);
});
