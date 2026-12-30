// Prerequisite checks, the restricted-pool guard, password hashing and repository SQL.
// Database access is replaced by fakes; no connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { checkRegistrationPrerequisites, checkVerificationPrerequisites, checkSessionPrerequisites, checkPasswordResetPrerequisites, emailReadiness } from '../src/auth/prerequisites.js';
import { getAuthPool } from '../src/auth/authDb.js';
import { hashPassword, verifyPassword, SPRING_BCRYPT_RE } from '../src/auth/password.service.js';
import { createAccountRepository, phoneVariants } from '../src/auth/account.repository.js';

const ALL_TABLES = [{ name: 'auctionhub_refresh_tokens' }, { name: 'auctionhub_registrations' }, { name: 'auctionhub_password_resets' }];
const MIGRATION_001 = ALL_TABLES.slice(0, 2);
// Everything registration needs besides the database: JWT secret, the other application's time zone and SMTP.
const JWT = {
  JWT_ACCESS_SECRET: 'k'.repeat(48), AUTH_LEGACY_TIME_ZONE: 'SYSTEM',
  SMTP_HOST: 'smtp.example.invalid', SMTP_USER: 'mailer', SMTP_PASSWORD: 'x', SMTP_FROM: 'no-reply@example.invalid',
};
// Exactly the minimum grants from docs/dba-requirements.md §2.2 (as MySQL 8 prints them).
const RESTRICTED_GRANTS = [
  { g: 'GRANT USAGE ON *.* TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT (`id`, `email`, `password_hash`, `full_name`, `phone_number`, `role`, `account_type`, `plan_expiry_date`, `blocked`, `failed_attempt`, `lock_time`, `is_email_verified`, `email_verification_token`, `created_at`, `updated_at`), INSERT (`email`, `password_hash`, `full_name`, `role`, `account_type`, `blocked`, `copy_count`, `is_email_verified`, `email_verification_token`, `is_verified`, `failed_attempt`, `created_at`, `updated_at`), UPDATE (`failed_attempt`, `lock_time`, `is_email_verified`, `email_verification_token`, `updated_at`) ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT ON `aquection_db`.`user_saved_auctions` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT ON `aquection_db`.`auctions` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT, INSERT, UPDATE, DELETE ON `aquection_db`.`auctionhub_refresh_tokens` TO `auctionhub_app`@`localhost`' },
  { g: 'GRANT SELECT, INSERT, UPDATE ON `aquection_db`.`auctionhub_registrations` TO `auctionhub_app`@`localhost`' },
];
const fakePool = ({ grants = RESTRICTED_GRANTS, tables = ALL_TABLES, fail, passwordFp = true } = {}) => () => ({
  query: async (sql) => {
    if (fail) throw Object.assign(new Error('connect failed'), { code: fail });
    if (/SHOW GRANTS/.test(sql)) return [grants];
    if (/information_schema\.TABLES/.test(sql)) return [tables];
    if (/information_schema\.COLUMNS/.test(sql)) return [passwordFp ? [{ name: 'password_fp' }] : []];
    throw new Error(`unexpected SQL: ${sql}`);
  },
});
const ready = { ready: true };
const codes = (list) => list.map((m) => m.code);
// A pinned server key is configured unless a test removes it (the fake pools never read the file).
const cfgWith = (env) => readAuthConfig({ NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_NAME: 'aquection_db', AUTH_DB_SERVER_PUBLIC_KEY: 'server_public_key.pem', ...env });

describe('registration prerequisites', () => {
  test('a development process never opens accounts on the production database, and does not even connect', async () => {
    for (const NODE_ENV of ['development', 'test', undefined]) {
      const cfg = cfgWith({ NODE_ENV, AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
      const getPool = () => { throw new Error('must not connect'); };
      for (const check of [checkSessionPrerequisites, checkRegistrationPrerequisites]) assert.deepEqual(codes(await check({ cfg, getPool })), ['DEVELOPMENT_ON_PRODUCTION']);
    }
  });

  test('default configuration → approval, DB user, migration, JWT secret and time zone missing (SMTP is not needed)', async () => {
    const missing = await checkRegistrationPrerequisites({ cfg: cfgWith({}), getPool: fakePool() });
    assert.deepEqual(codes(missing), ['SHARED_ACCOUNTS_NOT_APPROVED', 'AUTH_DB_USER_NOT_CONFIGURED', 'AUTH_MIGRATION_NOT_APPLIED', 'JWT_SECRET_NOT_CONFIGURED', 'LEGACY_TIME_ZONE_NOT_SET']);
  });

  test('registration and sign-in do not need SMTP; only optional email verification does', async () => {
    const base = { AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT };
    for (const drop of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM']) {
      const cfg = cfgWith({ ...base, [drop]: '' });
      assert.deepEqual(codes(await checkVerificationPrerequisites({ cfg, getPool: fakePool() })), ['SMTP_NOT_CONFIGURED'], drop);
      assert.deepEqual(await checkRegistrationPrerequisites({ cfg, getPool: fakePool() }), [], drop);
    }
    const noSmtp = cfgWith({ ...base, SMTP_HOST: '' });
    assert.deepEqual(await checkSessionPrerequisites({ cfg: noSmtp, getPool: fakePool() }), []);
  });

  test('the other application\'s time zone must be set on purpose: SYSTEM or ±HH:MM; anything else keeps both off', async () => {
    const base = { AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT };
    for (const tz of ['', 'Asia/Kolkata', '+5:30', '+15:00', 'system ']) {
      const cfg = cfgWith({ ...base, AUTH_LEGACY_TIME_ZONE: tz });
      assert.ok(codes(await checkSessionPrerequisites({ cfg, getPool: fakePool() })).includes('LEGACY_TIME_ZONE_NOT_SET'), JSON.stringify(tz));
    }
    for (const tz of ['SYSTEM', '+05:30', '+00:00', '-03:00']) {
      assert.deepEqual(await checkSessionPrerequisites({ cfg: cfgWith({ ...base, AUTH_LEGACY_TIME_ZONE: tz }), getPool: fakePool() }), [], tz);
    }
  });

  test('migration 001 applied in its earlier form (no password_fp) → AUTH_MIGRATION_OUTDATED', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    assert.deepEqual(codes(await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ passwordFp: false }) })), ['AUTH_MIGRATION_OUTDATED']);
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

  test('an account that could change other columns of existing records is refused, even with column-level grants', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const grants = [...RESTRICTED_GRANTS, { g: 'GRANT UPDATE (`password_hash`, `full_name`, `phone_number`, `updated_at`) ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' }];
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ grants }) });
    assert.deepEqual(codes(missing), ['AUTH_DB_USER_GRANTS_TOO_BROAD']);
    assert.match(missing[0].message, /UPDATE on users\.password_hash, users\.full_name, users\.phone_number/);
    const tableWide = [...RESTRICTED_GRANTS, { g: 'GRANT UPDATE ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' }];
    assert.match((await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ grants: tableWide }) }))[0].message, /UPDATE on every column of users/);
    const del = [...RESTRICTED_GRANTS, { g: 'GRANT DELETE ON `aquection_db`.`users` TO `auctionhub_app`@`localhost`' }];
    assert.match((await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ grants: del }) }))[0].message, /DELETE on users/);
  });

  test('registration and sign-in need only the two tables of migration 001 (password-reset table not required)', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    assert.deepEqual(await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ tables: MIGRATION_001 }) }), []);
  });

  test('password reset also needs migration 003', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const missing = await checkPasswordResetPrerequisites({ cfg, getPool: fakePool({ tables: MIGRATION_001 }) });
    assert.deepEqual(codes(missing), ['RESET_MIGRATION_NOT_APPLIED', 'EMAIL_NOT_CONFIGURED']);
    assert.match(missing[0].message, /missing: auctionhub_password_resets\)/);
  });

  test('migration not applied → lists the missing tables', async () => {
    const cfg = cfgWith({ AUTH_SHARED_ACCOUNTS_APPROVED: 'true', AUTH_DB_USER: 'auctionhub_app', AUTH_DB_PASSWORD: 'x', ...JWT });
    const missing = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ tables: [] }) });
    assert.deepEqual(codes(missing), ['AUTH_MIGRATION_NOT_APPLIED']);
    assert.match(missing[0].message, /missing: auctionhub_refresh_tokens, auctionhub_registrations\)/);
    // Half applied (sessions table only, the 001 of before 28 Dec 2026) → the registration table is named.
    const half = await checkRegistrationPrerequisites({ cfg, getPool: fakePool({ tables: [ALL_TABLES[0]] }) });
    assert.deepEqual(codes(half), ['AUTH_MIGRATION_NOT_APPLIED']);
    assert.match(half[0].message, /missing: auctionhub_registrations\)/);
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

  test('everything in place (SMTP, no SES) → nothing missing', async () => {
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

  test('create: one transaction, the users row the other application writes, then the Auctions2.0 registration record', async () => {
    const { log, pool } = recorder();
    assert.equal(await createAccountRepository(() => pool).createAccount(ROW), 42);
    assert.deepEqual(log.map((e) => (e.sql.match(/^\s*(BEGIN|COMMIT|ROLLBACK|RELEASE|INSERT INTO \w+)/) ?? [])[1]),
      ['BEGIN', 'INSERT INTO users', 'INSERT INTO auctionhub_registrations', 'COMMIT', 'RELEASE']);
    assert.match(log[2].sql, /^INSERT INTO auctionhub_registrations \(user_id, registered_at, code_sent_at\) VALUES \(\?, UTC_TIMESTAMP\(6\), UTC_TIMESTAMP\(6\)\)$/);
    assert.deepEqual(log[2].params, [42], 'the new users.id');
    const q = log[1];
    assert.match(q.sql, /INSERT INTO users/);
    assert.match(q.sql, /is_email_verified, email_verification_token, is_verified, failed_attempt/);
    assert.match(q.sql, /'USER', 'FREE', 0, 0, 0, NULL, 1, 0, NOW\(6\), NOW\(6\)/, 'USER, FREE, not blocked, copy 0, email NOT verified, no code, is_verified 1, 0 attempts');
    assert.doesNotMatch(q.sql, /phone_number|auctionhub_/);
    assert.deepEqual(q.params, [ROW.email, ROW.passwordHash, ROW.fullName]);
    assert.ok(!q.sql.includes('asha'), 'values never inlined');
  });

  test('a fixed time zone converts UTC for created_at/updated_at (passed as a parameter)', async () => {
    const { log, pool } = recorder();
    await createAccountRepository(() => pool, { legacyTimeZone: '+05:30' }).createAccount(ROW);
    assert.match(log[1].sql, /CONVERT_TZ\(UTC_TIMESTAMP\(6\), '\+00:00', \?\)/);
    assert.deepEqual(log[1].params.slice(-2), ['+05:30', '+05:30']);
  });

  test('create: if the registration record fails, the users row is rolled back (both or neither)', async () => {
    const { log, pool } = recorder();
    const conn = await pool.getConnection();
    const base = conn.query;
    conn.query = async (sql, params) => {
      if (/auctionhub_registrations/.test(sql)) { log.push({ sql, params }); throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); }
      return base(sql, params);
    };
    await assert.rejects(createAccountRepository(() => pool).createAccount(ROW), { code: 'ER_NO_SUCH_TABLE' });
    assert.deepEqual(log.map((e) => e.sql.trim().split(/\s+/).slice(0, 3).join(' ')),
      ['BEGIN', 'INSERT INTO users', 'INSERT INTO auctionhub_registrations', 'ROLLBACK', 'RELEASE']);
  });

  test('resend lookup: only Auctions2.0 registrations that are still unverified (join on the registration record)', async () => {
    const { log, pool } = recorder();
    pool.query = async (sql, params) => { log.push({ sql, params }); return [[{ id: 42, fullName: 'Asha', coolingDown: 0 }]]; };
    assert.deepEqual(await createAccountRepository(() => pool).findPendingRegistration('asha.r@example.com', 60), { id: 42, fullName: 'Asha', coolingDown: false });
    assert.match(log[0].sql, /FROM users u JOIN auctionhub_registrations r ON r\.user_id = u\.id/);
    assert.match(log[0].sql, /WHERE u\.email = \? AND u\.is_email_verified = 0/);
    assert.deepEqual(log[0].params, [60, 'asha.r@example.com']);
  });

  test('resend: new code only while unverified, and the send time recorded, in one transaction', async () => {
    const { log, pool } = recorder();
    const conn = await pool.getConnection();
    conn.query = async (sql, params) => { log.push({ sql, params }); return [{ affectedRows: 1 }]; };
    assert.equal(await createAccountRepository(() => pool).replaceVerificationCode(42, '777111'), true);
    assert.equal(log[0].sql, 'BEGIN');
    assert.match(log[1].sql, /^UPDATE users SET email_verification_token = \?, updated_at = NOW\(6\) WHERE id = \? AND is_email_verified = 0$/);
    assert.deepEqual(log[1].params, ['777111', 42]);
    assert.match(log[2].sql, /^UPDATE auctionhub_registrations SET code_sent_at = UTC_TIMESTAMP\(6\) WHERE user_id = \?$/);
    assert.equal(log[3].sql, 'COMMIT');
    // Already verified (0 rows) → nothing else written.
    const r2 = recorder();
    const c2 = await r2.pool.getConnection();
    c2.query = async (sql, params) => { r2.log.push({ sql, params }); return [{ affectedRows: 0 }]; };
    assert.equal(await createAccountRepository(() => r2.pool).replaceVerificationCode(42, '777111'), false);
    assert.ok(!r2.log.some((e) => /auctionhub_registrations/.test(e.sql)));
    assert.ok(r2.log.some((e) => e.sql === 'ROLLBACK'));
  });

  test('verification: guarded UPDATE of exactly is_email_verified, email_verification_token, updated_at', async () => {
    const { log, pool } = recorder();
    pool.query = async (sql, params) => { log.push({ sql, params }); return [{ affectedRows: 1 }]; };
    assert.equal(await createAccountRepository(() => pool).markEmailVerified(42, '042917'), true);
    assert.match(log[0].sql, /^UPDATE users SET is_email_verified = 1, email_verification_token = NULL, updated_at = NOW\(6\)\s+WHERE id = \? AND email_verification_token = \?$/);
    assert.deepEqual(log[0].params, [42, '042917']);
  });

  test('phoneVariants (profile editing) still covers stored formats', () => {
    assert.ok(phoneVariants('9876543210').includes('+919876543210'));
  });
});
