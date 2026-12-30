import { readAuthConfig, REQUIRED_AUTH_TABLES, PASSWORD_RESET_TABLES } from './auth.config.js';
import { findPrivilegeProblems } from '../config/dbPrivileges.js';
import { findAuthGrantProblems } from './authGrants.js';
import { transportConfigured } from '../config/dbTransport.js';
import { smtpConfigured } from './smtp.mailer.js';

/**
 * What must be true before AuctionHub may create an account in the shared `users` table.
 * Each missing item has a stable code (for operators and tests) and a plain message.
 */
export const PREREQUISITES = {
  DEVELOPMENT_ON_PRODUCTION: 'a local database: a development process may not use accounts on the production database',
  SHARED_ACCOUNTS_NOT_APPROVED: 'shared-account approval from the owner (AUTH_SHARED_ACCOUNTS_APPROVED)',
  AUTH_DB_USER_NOT_CONFIGURED: 'a restricted MySQL user for AuctionHub (AUTH_DB_USER / AUTH_DB_PASSWORD)',
  AUTH_DB_USER_FORBIDDEN: 'a restricted MySQL user; the configured account is not allowed for application writes',
  AUTH_DB_USER_PRIVILEGED: 'a restricted MySQL user; the configured account has more privileges than allowed',
  AUTH_DB_USER_GRANTS_TOO_BROAD: 'a restricted MySQL user that cannot change existing records; the configured account has rights beyond sign-in and registration',
  AUTH_DB_UNREACHABLE: 'a reachable database for the AuctionHub MySQL user',
  AUTH_DB_TRANSPORT_NOT_CONFIGURED: 'a verified database connection for the AuctionHub MySQL user (AUTH_DB_SERVER_PUBLIC_KEY or AUTH_DB_SSL_CA)',
  AUTH_MIGRATION_NOT_APPLIED: 'the approved AuctionHub database migration (001_auctionhub_auth)',
  RESET_MIGRATION_NOT_APPLIED: 'the approved password-reset migration (003_auctionhub_password_resets)',
  EMAIL_NOT_CONFIGURED: 'email delivery for password-reset links (AWS SES)',
  JWT_SECRET_NOT_CONFIGURED: 'a session signing secret of at least 32 bytes (JWT_ACCESS_SECRET)',
  AUTH_MIGRATION_OUTDATED: 'the current version of migration 001_auctionhub_auth (auctionhub_refresh_tokens.password_fp)',
  LEGACY_TIME_ZONE_NOT_SET: "the confirmed time zone of the other application's server (AUTH_LEGACY_TIME_ZONE)",
  SMTP_NOT_CONFIGURED: 'email delivery for optional verification codes (SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM)',
};

const item = (code, extra) => ({ code, message: PREREQUISITES[code] + (extra ? ` (${extra})` : '') });

/**
 * Email delivery. AWS SES is the approved provider but is NOT integrated yet:
 * no SES client is installed, so this reports "not configured" even when the variables are set.
 * It never pretends that mail can be sent.
 */
export function emailReadiness(cfg) {
  const { provider, from, sesRegion } = cfg.email;
  if (provider !== 'ses') return { ready: false, reason: 'EMAIL_PROVIDER is not set to ses' };
  if (!from || !sesRegion) return { ready: false, reason: 'EMAIL_FROM and AWS_SES_REGION are required' };
  return { ready: false, reason: 'the AWS SES integration is not installed yet' };
}

/**
 * Checks every prerequisite and returns the missing ones (empty array = ready).
 * Database checks are read-only (`SHOW GRANTS`, information_schema) and use only the restricted
 * AuctionHub account; they are skipped when that account isn't configured.
 *
 * @param {{ cfg?, getPool?, emailCheck? }} deps  injectable for tests
 */
/**
 * Registration needs exactly what sign-in needs (a new account must be able to log in straight away). It sends no
 * email, so it does not wait for SMTP (owner's decision 29 Dec 2026).
 */
export async function checkRegistrationPrerequisites({ cfg = readAuthConfig(), getPool } = {}) {
  return checkAuthPrerequisites({ cfg, getPool, needsEmail: false, needsJwt: true });
}

/** Optional email verification (verify-email, resend-verification): registration's prerequisites plus SMTP. */
export async function checkVerificationPrerequisites({ cfg = readAuthConfig(), getPool } = {}) {
  return checkAuthPrerequisites({ cfg, getPool, needsEmail: false, needsJwt: true, needsSmtp: true });
}

/** Sign-in, sessions and saved auctions: everything except sending email. */
export async function checkSessionPrerequisites({ cfg = readAuthConfig(), getPool } = {}) {
  return checkAuthPrerequisites({ cfg, getPool, needsEmail: false, needsJwt: true });
}

/** Password reset by email: sessions plus email delivery. */
export async function checkPasswordResetPrerequisites({ cfg = readAuthConfig(), getPool, emailCheck = emailReadiness } = {}) {
  return checkAuthPrerequisites({ cfg, getPool, emailCheck, needsEmail: true, needsJwt: true });
}

export const jwtSecretReady = (cfg) => Buffer.byteLength(cfg.jwt?.secret ?? '', 'utf8') >= 32;

async function checkAuthPrerequisites({ cfg, getPool, emailCheck = emailReadiness, needsEmail, needsJwt, needsSmtp = false }) {
  const missing = [];
  // Stops here: nothing is opened on the production database, not even to check it.
  if (cfg.developmentOnProduction) return [item('DEVELOPMENT_ON_PRODUCTION')];
  if (!cfg.sharedAccountsApproved) missing.push(item('SHARED_ACCOUNTS_NOT_APPROVED'));

  const user = cfg.db.user.toLowerCase();
  if (!cfg.db.user || !cfg.db.password) {
    missing.push(item('AUTH_DB_USER_NOT_CONFIGURED'));
    missing.push(item('AUTH_MIGRATION_NOT_APPLIED', 'cannot be checked until the restricted MySQL user exists'));
  } else if (cfg.forbiddenDbUsers.includes(user)) {
    missing.push(item('AUTH_DB_USER_FORBIDDEN'));
    missing.push(item('AUTH_MIGRATION_NOT_APPLIED', 'cannot be checked with a forbidden account'));
  } else if (!transportConfigured(cfg.db.transport)) {
    missing.push(item('AUTH_DB_TRANSPORT_NOT_CONFIGURED'));
    missing.push(item('AUTH_MIGRATION_NOT_APPLIED', 'cannot be checked until the connection is configured'));
  } else if (getPool) {
    try {
      const pool = getPool(cfg);
      const [grants] = await pool.query('SHOW GRANTS FOR CURRENT_USER()');
      const lines = grants.map((r) => Object.values(r)[0]);
      const problems = findPrivilegeProblems(lines);
      if (problems.length) missing.push(item('AUTH_DB_USER_PRIVILEGED', problems.join('; ')));
      // Stricter: no UPDATE/DELETE on any existing table, no access beyond what sign-in and registration use.
      const tooBroad = findAuthGrantProblems(lines, cfg.db.database);
      if (tooBroad.length) missing.push(item('AUTH_DB_USER_GRANTS_TOO_BROAD', tooBroad.join('; ')));

      const [rows] = await pool.query(
        'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)',
        [[...REQUIRED_AUTH_TABLES, ...(needsEmail ? PASSWORD_RESET_TABLES : [])]],
      );
      const found = new Set(rows.map((r) => r.name));
      const absent = REQUIRED_AUTH_TABLES.filter((t) => !found.has(t));
      if (absent.length) missing.push(item('AUTH_MIGRATION_NOT_APPLIED', `missing: ${absent.join(', ')}`));
      else {
        const [cols] = await pool.query(
          `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auctionhub_refresh_tokens' AND COLUMN_NAME = 'password_fp'`,
        );
        if (!cols.length) missing.push(item('AUTH_MIGRATION_OUTDATED'));
      }
      const absentReset = needsEmail ? PASSWORD_RESET_TABLES.filter((t) => !found.has(t)) : [];
      if (absentReset.length) missing.push(item('RESET_MIGRATION_NOT_APPLIED', `missing: ${absentReset.join(', ')}`));
    } catch (e) {
      missing.push(item('AUTH_DB_UNREACHABLE', e.code ?? 'connection failed'));
    }
  }

  if (needsJwt && !jwtSecretReady(cfg)) missing.push(item('JWT_SECRET_NOT_CONFIGURED'));
  if (!cfg.legacyTimeZoneSet) missing.push(item('LEGACY_TIME_ZONE_NOT_SET'));
  if (needsSmtp && !smtpConfigured(cfg.smtp)) missing.push(item('SMTP_NOT_CONFIGURED'));
  if (needsEmail) {
    const mail = emailCheck(cfg);
    if (!mail.ready) missing.push(item('EMAIL_NOT_CONFIGURED', mail.reason));
  }

  return missing;
}
