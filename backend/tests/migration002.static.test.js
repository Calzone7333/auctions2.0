// Static checks on the PREPARED (not executed) migration 002. Reads the .sql files only; no database connection.
// Guards the owner's rule: one new table inside aquection_db, nothing existing is changed, no accounts, no grants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
/** Executable SQL only: comments removed, split into statements. */
const statements = (sql) => sql
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((s) => s.trim()).filter(Boolean);

const up = statements(read('002_auctionhub_admins.up.sql'));
const down = statements(read('002_auctionhub_admins.down.sql'));
const upSql = up.join(';\n');

test('UP is a single CREATE TABLE auctionhub_admins (no IF NOT EXISTS, no other statement)', () => {
  assert.equal(up.length, 1);
  assert.match(up[0], /^CREATE TABLE auctionhub_admins \(/);
});

test('UP changes nothing that exists: no ALTER/DROP/RENAME/TRUNCATE/INSERT/UPDATE/DELETE/GRANT/CREATE USER/CREATE DATABASE', () => {
  for (const word of ['ALTER', 'DROP', 'RENAME', 'TRUNCATE', 'INSERT', 'UPDATE\\s', 'DELETE\\s+FROM', 'REPLACE\\s+INTO', 'GRANT', 'REVOKE', 'CREATE\\s+USER', 'CREATE\\s+DATABASE', 'CREATE\\s+SCHEMA', 'USE\\s']) {
    // "ON UPDATE CURRENT_TIMESTAMP" and "ON DELETE SET NULL" are column/FK clauses, not statements.
    const hits = upSql.replace(/ON (UPDATE|DELETE) (CURRENT_TIMESTAMP\(6\)|SET NULL)/g, '').match(new RegExp(`\\b${word}`, 'i'));
    assert.equal(hits, null, `unexpected ${word}`);
  }
});

test('UP never references the shared users table (or any other existing table)', () => {
  assert.doesNotMatch(upSql, /\busers\b/i);
  const refs = [...upSql.matchAll(/REFERENCES\s+`?(\w+)`?/gi)].map((m) => m[1]);
  assert.deepEqual(refs, ['auctionhub_admins']);
});

test('UP stores status, role and lock-out state, with safe defaults (disabled, least privilege)', () => {
  for (const col of ['email', 'full_name', 'password_hash', 'role', 'status', 'must_change_password', 'failed_login_count', 'locked_until', 'session_version', 'password_changed_at', 'last_login_at', 'created_at', 'updated_at']) {
    assert.match(upSql, new RegExp(`\\n\\s*${col}\\s`), `column ${col}`);
  }
  assert.match(upSql, /status\s+ENUM\('ACTIVE','DISABLED'\) NOT NULL DEFAULT 'DISABLED'/);
  assert.match(upSql, /role\s+ENUM\('VIEWER','ADMIN','SUPER_ADMIN'\) NOT NULL DEFAULT 'VIEWER'/);
  assert.match(upSql, /UNIQUE KEY uk_aha_email \(email\)/);
  assert.match(upSql, /chk_aha_bcrypt/);
  assert.doesNotMatch(upSql, /\b(plain|password)\s+VARCHAR/i, 'no plain-text password column');
  assert.doesNotMatch(upSql, /totp|otp_|mfa|second_factor/i, 'no second-factor columns (email + password sign-in, owner decision 25 Dec 2026)');
});

test('DOWN drops only auctionhub_admins', () => {
  assert.deepEqual(down, ['DROP TABLE IF EXISTS auctionhub_admins']);
});
