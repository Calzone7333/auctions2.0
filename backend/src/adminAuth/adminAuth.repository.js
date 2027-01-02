/**
 * MySQL access for admin sign-in. Touches ONLY auctionhub_admins (no users, no other table), through the
 * restricted ADMIN_DB_USER pool, with `?` placeholders only. Times are UTC (UTC_TIMESTAMP(6)).
 * Nothing here deletes a row: accounts are disabled, never removed.
 */
import { ADMIN_TABLE } from './adminAuth.config.js';

const COLUMNS = `id, email, full_name AS fullName, password_hash AS passwordHash, role, status,
  must_change_password AS mustChangePassword, failed_login_count AS failedLoginCount,
  (locked_until IS NOT NULL AND locked_until > UTC_TIMESTAMP(6)) AS locked, session_version AS sessionVersion,
  last_login_at AS lastLoginAt`;

export const toAdmin = (r) => r && ({
  id: Number(r.id),
  email: r.email,
  fullName: r.fullName,
  passwordHash: r.passwordHash,
  role: r.role,
  status: r.status,
  mustChangePassword: Boolean(Number(r.mustChangePassword)),
  failedLoginCount: Number(r.failedLoginCount ?? 0),
  locked: Boolean(Number(r.locked)),
  sessionVersion: Number(r.sessionVersion ?? 0),
  lastLoginAt: r.lastLoginAt ?? null,
});

export function createAdminRepository(getPool) {
  const q = async (sql, params) => (await getPool().query(sql, params))[0];
  return {
    async findByEmail(email) {
      return toAdmin((await q(`SELECT ${COLUMNS} FROM ${ADMIN_TABLE} WHERE email = ? LIMIT 1`, [email]))[0]);
    },
    async findById(id, tx = { query: q }) {
      return toAdmin((await tx.query(`SELECT ${COLUMNS} FROM ${ADMIN_TABLE} WHERE id = ? LIMIT 1`, [id]))[0]);
    },
    /**
     * One failed attempt. MySQL applies SET items left to right, so the later CASEs see the new count.
     * Reaching the limit locks the account for `minutes` and ends its sessions (session_version + 1).
     * A lock that has already EXPIRED starts a fresh count (this failure = 1) and is cleared, so one typo after
     * a lock-out doesn't lock the account again straight away.
     */
    async recordFailure(id, { maxFailures, minutes }) {
      await q(
        `UPDATE ${ADMIN_TABLE}
            SET failed_login_count = CASE WHEN locked_until IS NOT NULL AND locked_until <= UTC_TIMESTAMP(6) THEN 1
                                          ELSE LEAST(failed_login_count + 1, 65535) END,
                locked_until = CASE WHEN failed_login_count >= ? THEN UTC_TIMESTAMP(6) + INTERVAL ? MINUTE
                                    WHEN locked_until <= UTC_TIMESTAMP(6) THEN NULL
                                    ELSE locked_until END,
                session_version = CASE WHEN failed_login_count >= ? THEN session_version + 1 ELSE session_version END
          WHERE id = ?`,
        [maxFailures, minutes, maxFailures, id],
      );
    },
    /** Successful sign-in: clears the failure count and any expired lock, records the time. */
    async recordSuccess(id) {
      await q(
        `UPDATE ${ADMIN_TABLE} SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(6) WHERE id = ?`,
        [id],
      );
    },
    /** Ends every session of this admin (sign-out everywhere). */
    async bumpSessionVersion(id) {
      await q(`UPDATE ${ADMIN_TABLE} SET session_version = session_version + 1 WHERE id = ?`, [id]);
    },
    /** New password; clears the forced-change flag and ends every existing session. */
    async changePassword(id, passwordHash) {
      await q(
        `UPDATE ${ADMIN_TABLE}
            SET password_hash = ?, must_change_password = 0, password_changed_at = UTC_TIMESTAMP(6),
                session_version = session_version + 1
          WHERE id = ?`,
        [passwordHash, id],
      );
    },

    /**
     * First account only (adminSetup.service.js): SUPER_ADMIN, ACTIVE, with the owner's own password. A named lock makes
     * simultaneous requests wait for each other, and the INSERT itself adds a row only if the table is still empty.
     * → the new id, or null when an account already exists.
     */
    async createFirstSuperAdmin({ email, fullName, passwordHash }) {
      const conn = await getPool().getConnection();
      const lock = "CONCAT('ah_admin_setup:', LEFT(DATABASE(), 40))";
      let locked = false;
      try {
        const [[got]] = await conn.query(`SELECT GET_LOCK(${lock}, 10) AS ok`);
        locked = Number(got?.ok) === 1;
        if (!locked) throw new Error('Admin setup is busy');
        const [r] = await conn.query(
          `INSERT INTO ${ADMIN_TABLE} (email, full_name, password_hash, role, status, must_change_password, password_changed_at)
           SELECT ?, ?, ?, 'SUPER_ADMIN', 'ACTIVE', 0, UTC_TIMESTAMP(6) FROM DUAL
            WHERE NOT EXISTS (SELECT 1 FROM ${ADMIN_TABLE})`,
          [email, fullName, passwordHash],
        );
        return r.affectedRows === 1 ? Number(r.insertId) : null;
      } finally {
        if (locked) await conn.query(`SELECT RELEASE_LOCK(${lock})`).catch(() => {});
        conn.release();
      }
    },

    // ---- provisioning (scripts/provision-admin.js, and adminManagement.service.js for ADMIN/VIEWER) ----
    /** Also decides whether first-time setup is still open. */
    async countAdmins() {
      return Number((await q(`SELECT COUNT(*) AS n FROM ${ADMIN_TABLE}`))[0].n);
    },
    async insertAdmin({ email, fullName, passwordHash, role, status, createdBy = null }, tx = { query: q }) {
      const r = await tx.query(
        `INSERT INTO ${ADMIN_TABLE}
           (email, full_name, password_hash, role, status, must_change_password,
            password_changed_at, disabled_at, disabled_reason, created_by)
         VALUES (?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(6),
                 IF(? = 'DISABLED', UTC_TIMESTAMP(6), NULL), IF(? = 'DISABLED', 'pending_activation', NULL), ?)`,
        [email, fullName, passwordHash, role, status, status, status, createdBy],
      );
      return Number(r.insertId);
    },

    // ---- management by a SUPER_ADMIN (adminManagement.service.js, /api/admin/admins) --------
    /** Every admin account, oldest first. No password hash, no session version. */
    async listAdmins() {
      const rows = await q(
        `SELECT id, email, full_name AS fullName, role, status, must_change_password AS mustChangePassword,
                (locked_until IS NOT NULL AND locked_until > UTC_TIMESTAMP(6)) AS locked,
                last_login_at AS lastLoginAt, created_at AS createdAt, created_by AS createdBy,
                disabled_at AS disabledAt, disabled_reason AS disabledReason
           FROM ${ADMIN_TABLE} ORDER BY id`,
      );
      return rows.map((r) => ({
        id: Number(r.id), email: r.email, fullName: r.fullName, role: r.role, status: r.status,
        mustChangePassword: Boolean(Number(r.mustChangePassword)), locked: Boolean(Number(r.locked)),
        lastLoginAt: r.lastLoginAt ?? null, createdAt: r.createdAt ?? null, createdBy: r.createdBy == null ? null : Number(r.createdBy),
        disabledAt: r.disabledAt ?? null, disabledReason: r.disabledReason ?? null,
      }));
    },
    /**
     * Runs `fn(tx)` holding a named lock, so two account changes can never interleave (e.g. two SUPER_ADMINs acting
     * at once). `tx` has the same query helper on the locked connection.
     */
    async withManagementLock(fn) {
      const conn = await getPool().getConnection();
      const lock = "CONCAT('ah_admin_manage:', LEFT(DATABASE(), 40))";
      let locked = false;
      try {
        const [[got]] = await conn.query(`SELECT GET_LOCK(${lock}, 10) AS ok`);
        locked = Number(got?.ok) === 1;
        if (!locked) throw new Error('Admin account management is busy');
        return await fn({ query: async (sql, params) => (await conn.query(sql, params))[0] });
      } finally {
        if (locked) await conn.query(`SELECT RELEASE_LOCK(${lock})`).catch(() => {});
        conn.release();
      }
    },
    /** New role; ends that admin's sessions so the change applies at once. → true when the row changed. */
    async updateRole(id, role, tx = { query: q }) {
      const r = await tx.query(`UPDATE ${ADMIN_TABLE} SET role = ?, session_version = session_version + 1 WHERE id = ? AND role <> ?`, [role, id, role]);
      return r.affectedRows === 1;
    },
    /**
     * ACTIVE clears the disabled fields; DISABLED records when and why and ends every session. → true when changed.
     */
    async setStatus(id, status, reason, tx = { query: q }) {
      const r = status === 'ACTIVE'
        ? await tx.query(`UPDATE ${ADMIN_TABLE} SET status = 'ACTIVE', disabled_at = NULL, disabled_reason = NULL WHERE id = ? AND status <> 'ACTIVE'`, [id])
        : await tx.query(
          `UPDATE ${ADMIN_TABLE} SET status = 'DISABLED', disabled_at = UTC_TIMESTAMP(6), disabled_reason = ?, session_version = session_version + 1
            WHERE id = ? AND status <> 'DISABLED'`, [reason, id]);
      return r.affectedRows === 1;
    },

    // ---- recovery (scripts/provision-admin.js --reset-password / --unlock only; no HTTP route calls these) ----
    /**
     * Operator reset: a new temporary password that must be changed at the next sign-in. Also clears the failure count
     * and any lock, and ends every existing session (session_version + 1). Role and status are left untouched.
     */
    async resetPassword(id, passwordHash) {
      const r = await q(
        `UPDATE ${ADMIN_TABLE}
            SET password_hash = ?, must_change_password = 1, password_changed_at = UTC_TIMESTAMP(6),
                failed_login_count = 0, locked_until = NULL, session_version = session_version + 1
          WHERE id = ?`,
        [passwordHash, id],
      );
      return r.affectedRows === 1;
    },
    /** Operator unlock: clears the failure count and the lock. The password and sessions are not changed. */
    async unlock(id) {
      const r = await q(`UPDATE ${ADMIN_TABLE} SET failed_login_count = 0, locked_until = NULL WHERE id = ?`, [id]);
      return r.affectedRows === 1;
    },
  };
}
