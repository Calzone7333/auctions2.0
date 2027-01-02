import { randomBytes } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from '../auth/password.service.js';

/** Roles a SUPER_ADMIN may give through the panel. SUPER_ADMIN itself is never created or granted over HTTP. */
export const MANAGED_ROLES = Object.freeze(['ADMIN', 'VIEWER']);
/** Short codes for auctionhub_admins.disabled_reason (VARCHAR 64). */
export const DISABLE_REASONS = Object.freeze(['offboarded', 'security', 'inactive', 'other']);

const TABLE = 'auctionhub_admins';
const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

/**
 * A temporary password shown ONCE to the SUPER_ADMIN who created the account and never stored in clear or logged:
 * 18 random bytes in base64url (24 characters) plus a digit and a letter, so it always passes the admin password rules.
 * The new admin must replace it at first sign-in (must_change_password = 1).
 */
export const temporaryPassword = () => `${randomBytes(18).toString('base64url')}7a`;

/**
 * Admin account management (owner request 31 Dec 2026, Phase 4): SUPER_ADMIN only, enforced by the router AND here.
 *
 *   list()                      every admin account (no hashes)
 *   create(actor, body)         ADMIN or VIEWER only · starts DISABLED unless `activate` · temporary password returned once
 *   setRole(actor, id, role)    ADMIN ⇄ VIEWER · ends that admin's sessions
 *   setStatus(actor, id, s, r)  ACTIVE / DISABLED (+ reason code) · disabling ends that admin's sessions
 *
 * Rules, checked under a named lock so concurrent changes can't interleave:
 *   · the acting admin must still be an ACTIVE SUPER_ADMIN when the change is made;
 *   · nobody changes their own role or status (403 ADMIN_SELF_CHANGE);
 *   · SUPER_ADMIN accounts are never changed here (403 ADMIN_TARGET_PROTECTED): the first one comes from the one-time
 *     setup, any other from scripts/provision-admin.js on the server. So the panel can never remove the last SUPER_ADMIN;
 *   · nothing is deleted (the database account has no DELETE).
 * Every change is audited (admin.audit.js): actor, action, target id, field names; never the email or password.
 */
export function createAdminManagementService({ cfg, repo, audit, now = () => Date.now() }) {
  const record = (actor, action, key, fields, outcome) => audit({
    at: stamp(now()), adminId: actor.id, role: actor.role, action, table: TABLE, key: String(key), fields, outcome,
  });

  /** Re-reads the actor and target inside the lock, so a role or status changed a moment ago is respected. */
  async function guarded(actor, targetId, tx) {
    const me = await repo.findById(actor.id, tx);
    if (!me || me.role !== 'SUPER_ADMIN' || me.status !== 'ACTIVE') {
      throw ApiError.forbidden('Only an active SUPER_ADMIN can manage admin accounts.', 'SUPER_ADMIN_REQUIRED');
    }
    if (targetId === undefined) return { me };
    if (Number(targetId) === me.id) throw ApiError.forbidden("You can't change your own role or status.", 'ADMIN_SELF_CHANGE');
    const target = await repo.findById(Number(targetId), tx);
    if (!target) throw ApiError.notFound('No admin account has that id.', 'ADMIN_NOT_FOUND');
    if (target.role === 'SUPER_ADMIN') {
      throw ApiError.forbidden("SUPER_ADMIN accounts can't be changed from the panel.", 'ADMIN_TARGET_PROTECTED');
    }
    return { me, target };
  }

  return {
    list: () => repo.listAdmins(),

    async create(actor, { email, fullName, role, activate }) {
      if (!MANAGED_ROLES.includes(role)) throw ApiError.forbidden('Only ADMIN or VIEWER accounts can be created from the panel.', 'ADMIN_ROLE_NOT_ALLOWED');
      const password = temporaryPassword();
      const passwordHash = await hashPassword(password, cfg.bcryptCost);
      const status = activate ? 'ACTIVE' : 'DISABLED';
      const id = await repo.withManagementLock(async (tx) => {
        await guarded(actor, undefined, tx);
        try {
          return await repo.insertAdmin({ email, fullName, passwordHash, role, status, createdBy: actor.id }, tx);
        } catch (e) {
          if (e?.code === 'ER_DUP_ENTRY') throw ApiError.conflict('An admin account with this email already exists.', 'ADMIN_EMAIL_TAKEN');
          throw e;
        }
      });
      await record(actor, 'admins.create', id, ['email', 'fullName', 'role', 'status'], status);
      return {
        admin: { id, email, fullName, role, status, mustChangePassword: true },
        // Shown once. Not stored in clear, not logged, not retrievable later (a reset is done on the server).
        temporaryPassword: password,
      };
    },

    async setRole(actor, id, role) {
      if (!MANAGED_ROLES.includes(role)) throw ApiError.forbidden('Only ADMIN or VIEWER can be given from the panel.', 'ADMIN_ROLE_NOT_ALLOWED');
      const changed = await repo.withManagementLock(async (tx) => {
        await guarded(actor, id, tx);
        return repo.updateRole(Number(id), role, tx);
      });
      if (changed) await record(actor, 'admins.role', id, ['role'], role);
      return { id: Number(id), role, changed };
    },

    async setStatus(actor, id, status, reason) {
      const changed = await repo.withManagementLock(async (tx) => {
        await guarded(actor, id, tx);
        return repo.setStatus(Number(id), status, status === 'DISABLED' ? reason : null, tx);
      });
      if (changed) await record(actor, 'admins.status', id, status === 'DISABLED' ? ['status', 'disabledReason'] : ['status'], status);
      return { id: Number(id), status, changed };
    },
  };
}
