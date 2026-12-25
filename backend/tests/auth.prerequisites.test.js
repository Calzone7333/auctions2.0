// Prerequisite checks, the restricted-pool guard, password hashing and repository SQL.
// Database access is replaced by fakes; no connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { checkRegistrationPrerequisites, checkPasswordResetPrerequisites, emailReadiness } from '../src/auth/prerequisites.js';
import { getAuthPool } from '../src/auth/authDb.js';
import { hashPassword, verifyPassword, SPRING_BCRYPT_RE } from '../src/auth/password.service.js';
import { createAccountRepository, phoneVariants } from '../src/auth/account.repository.js';

const ALL_TABLES = [{ name: 'auctionhub_refresh_tokens' }, { name: 'auctionhub_password_resets' }];
const JWT = { JWT_ACCESS_SECRET: 'k'.repeat(48) };
// Exactly the minimum grants from docs/dba-requirements.md §2.2 (as MySQL 8 prints them).
const RESTRICTED_GRANTS = [
  { g: 'GRANT USAGE ON *.* TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT (`id`, `email`, `password_hash`, `full_name`, `phone_number`, `role`, `account_type`, `plan_expiry_date`, `blocked`, `locked_until`, `is_email_verified`, `created_at`, `updated_at`), INSERT (`email`, `password_hash`, `full_name`, `role`, `account_type`, `blocked`, `copy_count`, `is_email_verified`, `is_verified`, `failed_attempt`, `created_at`, `updated_at`) ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT ON `aquection_db`.`user_saved_auctions` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT ON `aquection_db`.`auctions` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT, INSERT, UPDATE, DELETE ON `aquection_db`.`auctionhub_refresh_tokens` TO `auctionhub_app`@`localhost`' },
];
const fakePool = ({ grants = RESTRICTED_GRANTS, tables = ALL_TABLES, fail } = {}) => () => ({
  query: async (sql) => {
    if (fail) throw Object.assign(new Error('connect failed'), { code: fail });
    if (/SHOW GRANTS/.test(sql)) return [grants];
    if (/information_schema\.TABLES/.test(sql)) return [tables];
    throw new Error(`unexpected SQL: ${sql}`);
  },
});
const ready = { ready: true };
const codes = (list) => list.map((m) => m.code);
// A pinned server key is configured unless a test removes it (the fake pools never read the file).
const cfgWith = (env) => readAuthConfig({ DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_NAME: 'aquection_db', AUTH_DB_SERVER_PUBLIC_KEY: 'server_public_key.pem', ...env });

describe('registration prerequisites', () => {
  test('default configuration → approval, DB user, migration and JWT secret missing; email is NOT a registration prerequisite', async () => {
    const missing = await checkRegistrationPrerequisites({ cfg: cfgWith({}), getPool: fakePool() });
    assert.deepEqual(codes(missing), ['SHARED_ACCOUNTS_NOT_APPROVED', 'AUTH_DB_USER_NOT_CONFIGURED', 'AUTH_MIGRATION_NOT_APPLIED', 'JWT_SECRET_NOT_CONFIGURED']);
  });

  test('password reset still requires email delivery', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    assert.deepEqual(codes(await checkPasswordResetPrerequisites({ cfg, getPool: fakePool() })), ['EMAIL_NOT_CONFIGURED']);
  });

  test('the hado account is refused even when everything else is set', async () => {
    for (const user of ['hado', 'HADO', 'root']) {
      const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: user, AUTH_DB_PASSWORD: 'x' });
      let poolUsed = false;
      const missing = await checkRegistrationPrerequisites({ cfg, getPool: () => { poolUsed = true; return fakePool()(); }, emailCheck: () => ready });
      assert.ok(codes(missing).includes('AUTH_DB_USER_FORBIDDEN'), user);
      assert.equal(poolUsed, false, 'no connection attempted with a forbidden account');
    }
  });

  test('a configured account with server-wide privileges is flagged', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const grants = [{ g: 'GRANT SELECT, INSERT, DROP, SUPER ON *.* TO `auctionhub_app`@`localhost` WITH GRANT OPTION' }];
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ grants }), emailCheck: () => ready });
    assert.deepEqual(codes(missing), ['AUTH_DB_USER_PRIVILEGED', 'AUTH_DB_USER_GRANTS_TOO_BROAD']);
  });

  test('an account that could change existing records is refused (A4), even with table-level grants only', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const grants = [...RESTRICTED_GRANTS, { g: 'GRANT UPDATE (`password_hash`, `full_name`, `phone_number`, `updated_at`) ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' }];
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ grants }) });
    assert.deepEqual(codes(missing), ['AUTH_DB_USER_GRANTS_TOO_BROAD']);
    assert.match(missing[0].message, /UPDATE on users/);
  });

  test('registration and sign-in need only auctionhub_refresh_tokens (password-reset table not required)', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    assert.deepEqual(await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ tables: [ALL_TABLES[0]] }) }), []);
  });

  test('password reset also needs migration 003', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const missing = await checkPasswordResetPrerequisites({ cfg, getPool: fakePool({ tables: [ALL_TABLES[0]] }) });
    assert.deepEqual(codes(missing), ['RESET_MIGRATION_NOT_APPLIED', 'EMAIL_NOT_CONFIGURED']);
    assert.match(missing[0].message, /missing: auctionhub_password_resets\)/);
  });

  test('migration not applied → lists the missing tables', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ tables: [] }) });
    assert.deepEqual(codes(missing), ['AUTH_MIGRATION_NOT_APPLIED']);
    assert.match(missing[0].message, /missing: auctionhub_refresh_tokens\)/);
    assert.doesNotMatch(missing[0].message, /email_verifications/);
  });

  test('no TLS CA and no pinned server key → AUTH_DB_TRANSPORT_NOT_CONFIGURED, no connection attempted', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT, AUTH_DB_SERVER_PUBLIC_KEY: '' });
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: () => { throw new Error('must not connect'); } });
    assert.deepEqual(codes(missing), ['AUTH_DB_TRANSPORT_NOT_CONFIGURED', 'AUTH_MIGRATION_NOT_APPLIED']);
    // The shared DB_SSL_CA / DB_SERVER_PUBLIC_KEY also count.
    const shared = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT, AUTH_DB_SERVER_PUBLIC_KEY: '', DB_SSL_CA: 'ca.pem' });
    assert.deepEqual(await checkRegistrationPrerequisites({ cfg: shared, getPool: fakePool() }), []);
  });

  test('database unreachable → AUTH_DB_UNREACHABLE (no crash)', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ fail: 'ECONNREFUSED' }) });
    assert.deepEqual(codes(missing), ['AUTH_DB_UNREACHABLE']);
  });

  test('approval flag only accepts an explicit true', async () => {
    for (const v of ['', 'false', '0', 'no', 'maybe']) {
      const missing = await checkRegistrationPrerequisites({ cfg: cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: v }) });
      assert.ok(codes(missing).includes('SHARED_ACCOUNTS_NOT_APPROVED'), v);
    }
  });

  test('everything in place (without any email provider) → nothing missing', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    assert.deepEqual(await checkRegistrationPrerequisites({ cfg, getPool: fakePool() }), []);
  });

  test('email: SES is never reported ready while the integration is not installed', () => {
    assert.equal(emailReadiness(cfgWith({})).ready, false);
    assert.match(emailReadiness(cfgWith({ EMAIL_PROVIDER: 'smtp' })).reason, /not set to ses/);
    assert.match(emailReadiness(cfgWith({ EMAIL_PROVIDER: 'ses' })).reason, /EMAIL_FROM and AWS_SES_REGION/);
    const full = emailReadiness(cfgWith({ EMAIL_PROVIDER: 'ses', EMAIL_FROM: 'no-reply@example.com', AWS_SES_REGION: 'ap-south-1' }));
    assert.equal(full.ready, false);
    assert.match(full.reason, /not installed/);
  });
});

describe('restricted auth pool guard', () => {
  test('refuses to start without AUTH_DB_USER, never falling back to DB_USER', () => {
    const cfg = cfgWith({ DB_USER: 'hado', DB_PASSWORD: 'x' });
    assert.throws(() => getAuthPool(cfg), (e) => e.code === 'AUTH_DB_USER_NOT_CONFIGURED');
  });
  test('refuses forbidden accounts', () => {
    const cfg = cfgWith({ AUTH_DB_USER: 'hado', AUTH_DB_PASSWORD: 'x' });
    assert.throws(() => getAuthPool(cfg), (e) => e.code === 'AUTH_DB_USER_FORBIDDEN');
  });
});

describe('Spring-compatible bcrypt', () => {
  test('hashes are $2a$, 60 chars, match Spring\'s pattern and verify', async () => {
    const h = await hashPassword('Harbour!Lights7', 10);
    assert.match(h, SPRING_BCRYPT_RE);
    assert.ok(h.startsWith('$2a$10$'));
    assert.equal(h.length, 60);
    assert.ok(await verifyPassword('Harbour!Lights7', h));
    assert.equal(await verifyPassword('harbour!lights7', h), false);
  });
  test('verifies hashes written in the existing $2a$10 / $2a$12 format', async () => {
    for (const cost of [10, 12]) {
      const spring = (await bcrypt.hash('Existing-user-pass1', cost)).replace(/^\$2b\$/, '$2a$');
      assert.ok(await verifyPassword('Existing-user-pass1', spring), `cost ${cost}`);
    }
  });
  test('rejects >72-byte passwords and tolerates malformed hashes', async () => {
    await assert.rejects(hashPassword('a'.repeat(73), 10));
    assert.equal(await verifyPassword('x', 'not-a-hash'), false);
    assert.equal(await verifyPassword('x', null), false);
  });
});

describe('account repository SQL (fake connection)', () => {
  const recorder = () => {
    const log = [];
    const conn = {
      query: async (sql, params) => { log.push({ sql, params }); return /INSERT INTO users/.test(sql) ? [{ insertId: 42 }] : [[]]; },
      beginTransaction: async () => log.push({ sql: 'BEGIN' }),
      commit: async () => log.push({ sql: 'COMMIT' }),
      rollback: async () => log.push({ sql: 'ROLLBACK' }),
      release: () => log.push({ sql: 'RELEASE' }),
    };
    return { log, pool: { query: conn.query, getConnection: async () => conn } };
  };
  const ROW = { fullName: 'Asha Raman', email: 'asha.r@example.com', passwordHash: '$2a$12$' + 'x'.repeat(53) };

  test('duplicate check is one parameterised SELECT on email', async () => {
    const { log, pool } = recorder();
    assert.equal(await createAccountRepository(() => pool).emailExists('asha.r@example.com'), false);
    assert.equal(log.length, 1);
    assert.match(log[0].sql, /^SELECT 1 FROM users WHERE email = \? LIMIT 1$/);
    assert.deepEqual(log[0].params, ['asha.r@example.com']);
  });

  test('create: a single parameterised INSERT into users; no other table, no transaction, no phone', async () => {
    const { log, pool } = recorder();
    assert.equal(await createAccountRepository(() => pool).createAccount(ROW), 42);
    assert.equal(log.length, 1);
    const q = log[0];
    assert.match(q.sql, /INSERT INTO users/);
    assert.match(q.sql, /'USER', 'FREE', 0, 0, 0, 0, 0/, 'role USER, FREE, not blocked, copy_count 0, email NOT verified, not verified, 0 attempts');
    assert.doesNotMatch(q.sql, /phone_number|auctionhub_/);
    assert.deepEqual(q.params, [ROW.email, ROW.passwordHash, ROW.fullName]);
    assert.ok(!q.sql.includes('asha'), 'values never inlined');
  });

  test('phoneVariants (profile editing) still covers stored formats', () => {
    assert.ok(phoneVariants('9876543210').includes('+919876543210'));
  });
});
