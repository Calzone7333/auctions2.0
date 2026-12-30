import { readDbTransport, transportConfigured } from '../config/dbTransport.js';
import { developmentOnProduction, readPaymentMode } from './paymentMode.js';

/**
 * Settings for Razorpay payments. Everything is OFF unless a person switches it on:
 *   PAYMENTS_ENABLED=true          turns the endpoints on (anything else: 503 PAYMENTS_UNAVAILABLE)
 *   PAYMENTS_MODE=test|live        which credentials are used (paymentMode.js); the key must be of the same kind
 *   PAYMENTS_TEST_APPROVED=true    needed in test mode; in production also PAYMENT_TESTER_IDS
 *   PAYMENTS_LIVE_APPROVED=true    needed in live mode, which runs only in production
 * Test and live credentials have separate names (RAZORPAY_TEST_…, RAZORPAY_LIVE_…), so neither replaces the other.
 * Switches must be exactly "true". `problems` name settings, never their values.
 */
const str = (v) => String(v ?? '').trim();
const int = (v, d) => (Number.isInteger(Number(v)) && str(v) !== '' ? Number(v) : d);
const KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{8,40}$/;
/** The other application's clock, shared with sign-in (AUTH_LEGACY_TIME_ZONE, auth/auth.config.js). */
const LEGACY_TZ_RE = /^(SYSTEM|[+-](0\d|1[0-4]):[0-5]\d)$/;
/** Accounts that must never be used for payment writes, whatever is configured. */
const FORBIDDEN_DB_USERS = ['hado', 'root', 'debian-sys-maint'];
export const MIN_WEBHOOK_SECRET = 16;

export function readPaymentsConfig(e = process.env) {
  const access = readPaymentMode(e);
  const { mode } = access;
  const prefix = `RAZORPAY_${(mode ?? 'test').toUpperCase()}`;
  const other = `RAZORPAY_${mode === 'live' ? 'TEST' : 'LIVE'}`;
  const [KEY, SECRET, HOOK] = ['KEY_ID', 'KEY_SECRET', 'WEBHOOK_SECRET'].map((n) => `${prefix}_${n}`);
  const cfg = {
    enabled: str(e.PAYMENTS_ENABLED) === 'true',
    liveApproved: str(e.PAYMENTS_LIVE_APPROVED) === 'true',
    mode,
    access,
    keyId: str(e[KEY]),
    keySecret: str(e[SECRET]),
    webhookSecret: str(e[HOOK]),
    legacyTimeZone: LEGACY_TZ_RE.test(str(e.AUTH_LEGACY_TIME_ZONE)) ? str(e.AUTH_LEGACY_TIME_ZONE) : 'SYSTEM',
    db: {
      host: str(e.DB_HOST), port: int(e.DB_PORT, 3306), database: str(e.DB_NAME),
      user: str(e.PAY_DB_USER), password: e.PAY_DB_PASSWORD ?? '',
      transport: readDbTransport(e, 'PAY_DB'),
    },
  };
  const problems = [];
  if (!cfg.enabled) problems.push('PAYMENTS_ENABLED is not true');
  if (developmentOnProduction(e)) problems.push('a development process may not take payments on the production database');
  if (!mode) problems.push('PAYMENTS_MODE is not test or live');
  if (mode === 'live' && !cfg.liveApproved) problems.push('live mode is set without PAYMENTS_LIVE_APPROVED');
  if (mode === 'live' && !access.isProd) problems.push('live mode is accepted only when NODE_ENV is production');
  // Test cards cost nothing, so test mode needs its own approval and, on the public site, a list of tester accounts.
  if (mode === 'test' && !access.testApproved) problems.push('test mode is set without PAYMENTS_TEST_APPROVED');
  if (access.testerIdsInvalid) problems.push('PAYMENT_TESTER_IDS is not a comma-separated list of account ids');
  else if (mode === 'test' && access.isProd && !access.testerIds.size) problems.push('PAYMENT_TESTER_IDS is empty; test mode in production is for named testers only');

  const kind = KEY_ID.exec(cfg.keyId)?.[1];
  if (!cfg.keyId) problems.push(`${KEY} is not set`);
  else if (!kind) problems.push(`${KEY} is not a Razorpay key id`);
  else if (mode && kind !== mode) problems.push(`${KEY} is not a ${mode} key`);
  if (!cfg.keySecret) problems.push(`${SECRET} is not set`);
  if (!cfg.webhookSecret) problems.push(`${HOOK} is not set`);
  else if (cfg.webhookSecret.length < MIN_WEBHOOK_SECRET) problems.push(`${HOOK} is shorter than ${MIN_WEBHOOK_SECRET} characters`);
  if (cfg.keySecret && cfg.webhookSecret === cfg.keySecret) problems.push(`${HOOK} must differ from ${SECRET}`);
  // The secret is what tells a test event from a live one.
  if (cfg.webhookSecret && cfg.webhookSecret === str(e[`${other}_WEBHOOK_SECRET`])) problems.push('the test and live webhook secrets must be different');
  // Needed to start a purchase after verified Premium the other application gave (its expiry is in its own clock).
  if (!LEGACY_TZ_RE.test(str(e.AUTH_LEGACY_TIME_ZONE))) problems.push('AUTH_LEGACY_TIME_ZONE is not set');

  const user = cfg.db.user.toLowerCase();
  if (!cfg.db.host || !cfg.db.database) problems.push('DB_HOST and DB_NAME are not set');
  if (!cfg.db.user || !cfg.db.password) problems.push('PAY_DB_USER and PAY_DB_PASSWORD are not set');
  else if (FORBIDDEN_DB_USERS.includes(user)) problems.push('PAY_DB_USER is an account that may not be used for payments');
  else if ([e.DB_USER, e.AUTH_DB_USER, e.DB_WRITE_USER, e.ADMIN_DB_USER, e.ADMIN_READ_DB_USER].some((u) => str(u).toLowerCase() === user)) problems.push('PAY_DB_USER must be its own account, not one used elsewhere in the app');
  if (!transportConfigured(cfg.db.transport)) problems.push('PAY_DB_SERVER_PUBLIC_KEY or PAY_DB_SSL_CA (or the shared DB_* setting) is not set');
  return { ...cfg, problems };
}
