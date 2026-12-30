import { randomBytes } from 'node:crypto';
import { ADMIN_ROLES } from './adminAuth.config.js';
import { adminEmailField, adminPasswordField } from './adminAuth.schemas.js';
import { hashPassword } from '../auth/password.service.js';

/**
 * Creating an admin account (docs/admin-auth.md §Provisioning). There is no sign-up and no default admin.
 * An account is created by an operator with shell access, through scripts/provision-admin.js, and only when:
 *   - the owner has approved admin sign-in and every prerequisite passes (same check as /login), and
 *   - --execute is given (the default is a dry run that touches nothing).
 * The new account gets a random temporary password (must be changed at first sign-in). Only its bcrypt hash is
 * stored; the password is shown ONCE on the operator's interactive terminal and never logged or stored in plain text.
 */
export function parseArgs(argv) {
  const out = { role: 'VIEWER', activate: false, execute: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--email') out.email = argv[++i];
    else if (a === '--name') out.fullName = argv[++i];
    else if (a === '--role') out.role = String(argv[++i] ?? '').toUpperCase();
    else if (a === '--activate') out.activate = true;
    else if (a === '--execute') out.execute = true;
    else if (a === '--reset-password' || a === '--unlock') {
      if (out.action) throw new Error('Use only one of --reset-password and --unlock.');
      out.action = a === '--unlock' ? 'unlock' : 'reset-password';
    }
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return out;
}

/** 20 characters from a 64-symbol alphabet (~120 bits), always with a letter and a digit. */
export function temporaryPassword(rand = randomBytes) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#$%^&*';
  for (;;) {
    const p = [...rand(20)].map((b) => alphabet[b % alphabet.length]).join('');
    if (/\p{L}/u.test(p) && /\d/.test(p) && adminPasswordField.safeParse(p).success) return p;
  }
}

/** Validates the request and prepares everything to insert. Pure apart from randomness; no database. */
export async function buildProvisioningPlan({ email, fullName, role = 'VIEWER', activate = false }, cfg) {
  const e = adminEmailField.safeParse(email ?? '');
  if (!e.success) throw new Error('A valid --email is required.');
  const name = String(fullName ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) throw new Error('--name must be 2–120 characters.');
  if (!ADMIN_ROLES.includes(role)) throw new Error(`--role must be one of ${ADMIN_ROLES.join(', ')}.`);
  const tempPassword = temporaryPassword();
  return {
    record: {
      email: e.data, fullName: name, role, status: activate ? 'ACTIVE' : 'DISABLED',
      passwordHash: await hashPassword(tempPassword, cfg.bcryptCost),
    },
    secrets: { tempPassword },
  };
}

/** Safe summary for the terminal and tests: no hash, no secrets. */
export const describePlan = ({ record }) =>
  `email=${record.email} name="${record.fullName}" role=${record.role} status=${record.status} must_change_password=1`;

/**
 * Runs the plan. Dry run (execute=false): checks only, writes nothing, reveals no secrets.
 * Execute: refuses unless every prerequisite passes; the first account ever created must be SUPER_ADMIN;
 * a duplicate email is refused (unique key). Returns { executed, id?, missing? }.
 */
export async function runProvisioning({ plan, repo, checkPrerequisites, execute }) {
  const missing = await checkPrerequisites();
  if (!execute) return { executed: false, missing };
  if (missing.length) return { executed: false, missing };
  if ((await repo.countAdmins()) === 0 && plan.record.role !== 'SUPER_ADMIN') {
    throw new Error('The first admin account must be created with --role SUPER_ADMIN.');
  }
  if (await repo.findByEmail(plan.record.email)) throw new Error('An admin account with this email already exists.');
  const id = await repo.insertAdmin(plan.record);
  return { executed: true, id, missing: [] };
}

/**
 * Recovery for an EXISTING admin account, from the server's command line only (scripts/provision-admin.js):
 *   reset-password → a new random temporary password (shown once on the operator's terminal), must be changed at the next
 *                    sign-in; also clears any lock and ends every session. Role and status are not changed.
 *   unlock         → clears the failure count and the lock; the password and sessions are unchanged.
 * There is deliberately no HTTP route, page or e-mail flow for either. Same rules as creating an account: dry run unless
 * execute, and nothing is written unless every admin sign-in prerequisite passes.
 * → { executed, missing, admin: { id, email, role, status, locked, failedLoginCount }, secrets?, note? }
 */
export async function runRecovery({ action, email, repo, checkPrerequisites, execute, cfg }) {
  if (action !== 'reset-password' && action !== 'unlock') throw new Error('Unknown recovery action.');
  const e = adminEmailField.safeParse(email ?? '');
  if (!e.success) throw new Error('A valid --email is required.');
  const missing = await checkPrerequisites();
  if (missing.length) return { executed: false, missing };
  const found = await repo.findByEmail(e.data);
  if (!found) throw new Error('No admin account has this email.');
  const admin = {
    id: found.id, email: found.email, role: found.role, status: found.status,
    locked: found.locked, failedLoginCount: found.failedLoginCount,
  };
  if (action === 'unlock' && !found.locked && found.failedLoginCount === 0) {
    return { executed: false, missing: [], admin, note: 'The account is not locked and has no failed attempts; nothing to do.' };
  }
  if (!execute) return { executed: false, missing: [], admin };
  if (action === 'unlock') {
    if (!(await repo.unlock(found.id))) throw new Error('The account could not be updated.');
    return { executed: true, missing: [], admin };
  }
  const tempPassword = temporaryPassword();
  if (!(await repo.resetPassword(found.id, await hashPassword(tempPassword, cfg.bcryptCost)))) {
    throw new Error('The account could not be updated.');
  }
  return { executed: true, missing: [], admin, secrets: { tempPassword } };
}
