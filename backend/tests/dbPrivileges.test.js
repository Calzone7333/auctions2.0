import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPrivilegeProblems } from '../src/config/dbPrivileges.js';

test('full server admin account is flagged', () => {
  const p = findPrivilegeProblems([
    'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, RELOAD, SHUTDOWN, PROCESS, FILE, SUPER ON *.* TO `admin`@`%` WITH GRANT OPTION',
    'GRANT APPLICATION_PASSWORD_ADMIN,AUDIT_ADMIN ON *.* TO `admin`@`%` WITH GRANT OPTION',
  ]);
  assert.ok(p.some((x) => x.includes('server-wide')));
  assert.ok(p.some((x) => x.includes('grant privileges')));
});

test('ALL PRIVILEGES on the schema is flagged', () => {
  assert.ok(findPrivilegeProblems(['GRANT USAGE ON *.* TO `u`@`localhost`', 'GRANT ALL PRIVILEGES ON `aquection_db`.* TO `u`@`localhost`']).length > 0);
});

test('restricted read-only / table-level account passes', () => {
  assert.deepEqual(findPrivilegeProblems([
    'GRANT USAGE ON *.* TO `auctionhub_app`@`localhost`',
    'GRANT SELECT ON `aquection_db`.`auctions` TO `auctionhub_app`@`localhost`',
    'GRANT SELECT, INSERT, DELETE ON `aquection_db`.`auctionhub_saved_auctions` TO `auctionhub_app`@`localhost`',
    'GRANT SELECT, INSERT, UPDATE (`full_name`, `phone_number`) ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`',
  ]), []);
});

test('schema-wide SELECT only passes', () => {
  assert.deepEqual(findPrivilegeProblems(['GRANT USAGE ON *.* TO `ro`@`%`', 'GRANT SELECT, SHOW VIEW ON `aquection_db`.* TO `ro`@`%`']), []);
});
