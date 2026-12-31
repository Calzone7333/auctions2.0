// A4: the sign-in account must not be able to change existing records. Pure function; no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAuthGrantProblems, AUTH_TABLE_PRIVILEGES } from '../src/auth/authGrants.js';

const DB = 'aquection_db';
const TO = ' TO `auctionhub_app`@`localhost`';
const g = (privs, target) => `GRANT ${privs} ON ${target}${TO}`;
const USERS_SELECT = 'SELECT (`id`, `email`, `password_hash`, `full_name`, `phone_number`, `role`, `account_type`, `plan_expiry_date`, `blocked`, `locked_until`, `is_email_verified`, `created_at`, `updated_at`)';
const USERS_INSERT = 'INSERT (`email`, `password_hash`, `full_name`, `role`, `account_type`, `blocked`, `copy_count`, `is_email_verified`, `is_verified`, `failed_attempt`, `created_at`, `updated_at`)';
const MINIMUM = [
  `GRANT USAGE ON *.*${TO}`,
  g(`${USERS_SELECT}, ${USERS_INSERT}`, '`aquection_db`.`auctionhub_users`'),
  g('UPDATE (`failed_attempt`, `lock_time`, `full_name`, `phone_number`, `password_hash`, `is_email_verified`, `email_verification_token`, `updated_at`)', '`aquection_db`.`auctionhub_users`'),
  g('SELECT', '`aquection_db`.`auctionhub_saved_auctions`'),
  g('SELECT', '`aquection_db`.`auctions`'),
  g('SELECT, INSERT, UPDATE, DELETE', '`aquection_db`.`auctionhub_refresh_tokens`'),
];

test('the minimum grants from dba-requirements.md §2.2 pass (column names such as updated_at are not privileges)', () => {
  assert.deepEqual(findAuthGrantProblems(MINIMUM, DB), []);
});

test('the password-reset table grant (migration 003, later) is also accepted', () => {
  assert.deepEqual(findAuthGrantProblems([...MINIMUM, g('SELECT, INSERT, UPDATE, DELETE', '`aquection_db`.`auctionhub_password_resets`')], DB), []);
});

test('UPDATE or DELETE on an existing shared table is refused, column-limited or not', () => {
  for (const [line, re] of [
    [g('UPDATE (`password_hash`, `full_name`, `phone_number`, `updated_at`)', '`aquection_db`.`users`'), /UPDATE on users/],
    [g('DELETE', '`aquection_db`.`users`'), /DELETE on users/],
    [g('UPDATE', '`aquection_db`.`auctionhub_saved_auctions`'), /UPDATE on auctionhub_saved_auctions/],
    [g('UPDATE', '`aquection_db`.`auctions`'), /UPDATE on auctions/],
    [g('ALL PRIVILEGES', '`aquection_db`.`users`'), /ALL PRIVILEGES on users/],
  ]) {
    const problems = findAuthGrantProblems([...MINIMUM, line], DB);
    assert.equal(problems.length, 1, line);
    assert.match(problems[0], re);
  }
});

test('tables sign-in and registration never use are refused, including payments and the admin table', () => {
  for (const table of ['payments', 'auctionhub_admins', 'auction_notices', 'blogs']) {
    assert.match(findAuthGrantProblems([...MINIMUM, g('SELECT', `\`aquection_db\`.\`${table}\``)], DB).join(), new RegExp(table));
  }
});

test('schema-wide, server-wide, other databases, grant option, roles and proxies are refused', () => {
  const cases = [
    g('SELECT', '`aquection_db`.*'),
    g('SELECT, INSERT', '*.*'),
    g('SELECT', '`other_db`.`users`'),
    `${g('SELECT', '`aquection_db`.`auctions`')} WITH GRANT OPTION`,
    `GRANT \`app_writer\`@\`%\`${TO}`,
    `GRANT PROXY ON ''@''${TO}`,
  ];
  for (const line of cases) assert.ok(findAuthGrantProblems([...MINIMUM, line], DB).length > 0, line);
});

test('the allowlist never permits UPDATE or DELETE on a table AuctionHub does not own', () => {
  for (const [table, privs] of Object.entries(AUTH_TABLE_PRIVILEGES)) {
    if (table.startsWith('auctionhub_')) continue;
    assert.ok(!privs.includes('UPDATE') && !privs.includes('DELETE'), table);
  }
});
