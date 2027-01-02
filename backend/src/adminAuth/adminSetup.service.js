import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from '../auth/password.service.js';
import { publicAdmin } from './adminAuth.service.js';

const digest = (v) => createHash('sha256').update(String(v ?? ''), 'utf8').digest();
/** One answer for every closed case (no key set, wrong key, already done), so a visitor learns nothing. */
const closed = () => ApiError.forbidden('Admin setup is closed.', 'ADMIN_SETUP_CLOSED');

/**
 * One-time creation of the FIRST administrator, always SUPER_ADMIN (docs/admin-auth.md §5.1; owner request 29 Dec 2026).
 * Open only while ALL of these hold:
 *   1. ADMIN_SETUP_KEY is set (off by default) and the caller presents it: it is part of the private setup link, so a
 *      stranger who finds the page first cannot claim the account;
 *   2. every admin sign-in prerequisite passes;
 *   3. auctionhub_admins has no account at all. Accounts are never deleted (the database account has no DELETE), so once
 *      the first one exists this is closed for good, even if ADMIN_SETUP_KEY is left in place or that admin is disabled.
 * The key is compared before anything else, so without it nothing is read from the database.
 */
export function createAdminSetupService({ cfg, repo, checkPrerequisites, log = (line) => console.info(line), audit = () => {}, now = () => Date.now() }) {
  const assertKey = (key) => {
    if (!cfg.setupKeyReady || !timingSafeEqual(digest(key), digest(cfg.setupKey))) throw closed();
  };
  async function assertOpen(key) {
    assertKey(key);
    const missing = await checkPrerequisites();
    if (missing.length) {
      throw ApiError.unavailable("Admin setup isn't ready yet.", 'ADMIN_AUTH_UNAVAILABLE',
        cfg.isProd ? undefined : missing.map((m) => ({ field: 'prerequisite', code: m.code, issue: m.message })));
    }
    if ((await repo.countAdmins()) > 0) throw closed();
  }
  return {
    /** → true, or false when closed. Throws 503 only for the holder of the key. */
    async isOpen(key) {
      try { await assertOpen(key); return true; } catch (e) { if (e.code === 'ADMIN_SETUP_CLOSED') return false; throw e; }
    },
    async create(key, { fullName, email, password }) {
      await assertOpen(key);
      const passwordHash = await hashPassword(password, cfg.bcryptCost);
      // Decides again inside the INSERT: of two requests at the same moment, only one can succeed.
      const id = await repo.createFirstSuperAdmin({ email, fullName, passwordHash });
      if (!id) throw closed();
      log(`[admin-setup] first SUPER_ADMIN created: admin #${id}. Setup is now closed; remove ADMIN_SETUP_KEY.`);
      try {
        await audit({ at: new Date(now()).toISOString().replace('T', ' ').replace('Z', ''), adminId: id, role: 'SUPER_ADMIN', action: 'admin.setup',
          table: 'auctionhub_admins', key: String(id), fields: ['email', 'fullName', 'password', 'role'] });
      } catch (e) { log(`[admin-audit] could not record admin.setup: ${e.message}`); }
      return { admin: publicAdmin({ id, email, fullName, role: 'SUPER_ADMIN' }), nextStep: 'LOGIN' };
    },
  };
}
