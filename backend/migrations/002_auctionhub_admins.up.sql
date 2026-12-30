-- =====================================================================================
-- Migration 002_auctionhub_admins  (UP)
-- Status: PREPARED, NOT EXECUTED. Run only after the owner's explicit approval (and a DBA's).
--
-- What it does: creates ONE new table, `auctionhub_admins`, inside the existing `aquection_db`
-- database. It stores AuctionHub Admin Panel accounts and their status, independently of the
-- shared `users` table:
--   - no foreign key to `users` or any other existing table (no lock on them, nothing cascades);
--   - no ALTER, DROP, INSERT, UPDATE or DELETE on any existing table;
--   - no rows are inserted: the table starts EMPTY. There is no default administrator and no
--     default password. The FIRST account (SUPER_ADMIN) is created by the owner on the one-time
--     setup page (/admin/setup, only while this table is empty and ADMIN_SETUP_KEY is set); any
--     further account only with scripts/provision-admin.js. There is no public admin registration.
--   - no database user or GRANT is created here (see the commented block at the end).
--
-- Sign-in is email + password (bcrypt), with lock-out, forced first password change and
-- session_version revocation. No second-factor columns (owner decision, 25 Dec 2026).
--
-- Checked read-only on 25 Dec 2026: MySQL 8.0.46 (CHECK constraints are enforced), database
-- default utf8mb4 / utf8mb4_0900_ai_ci / InnoDB, and no table named auctionhub_admins exists.
--
-- Deliberately `CREATE TABLE` without IF NOT EXISTS: if a table with this name already exists the
-- script stops with an error instead of silently keeping a table of a different shape.
--
-- Run as:  a DBA account with CREATE on aquection_db (NOT an application account).
-- Verify:  SHOW CREATE TABLE auctionhub_admins;
--          SELECT COUNT(*) FROM auctionhub_admins;                          → 0
--          SELECT TABLE_NAME FROM information_schema.TABLES
--            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auctionhub_admins';   → 1 row
-- Rollback: 002_auctionhub_admins.down.sql
-- =====================================================================================

CREATE TABLE auctionhub_admins (
  id                   BIGINT       NOT NULL AUTO_INCREMENT,

  -- Sign-in identity. Stored lower-case and trimmed by the application; the CHECK enforces it.
  -- The ai_ci collation makes the UNIQUE key case- and accent-insensitive, so look-alike
  -- duplicates (Admin@x / admin@x) cannot both exist.
  email                VARCHAR(254) NOT NULL,
  full_name            VARCHAR(120) NOT NULL,

  -- bcrypt only ($2a$/$2b$/$2y$, cost 10-19, 60 chars). Never a plain or reversible password.
  password_hash        CHAR(60)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,

  -- Panel role, separate from users.role. Least privilege by default.
  --   VIEWER      read-only panel access
  --   ADMIN       read access; add/edit/publish auctions and blogs when ADMIN_WRITES_APPROVED is on
  --   SUPER_ADMIN everything ADMIN may do, plus pricing plans when ADMIN_PRICING_WRITES_APPROVED is on
  --   Nobody can delete through the panel. Accounts are created, reset and unlocked only on the
  --   server's command line (scripts/provision-admin.js), never through the panel or an API.
  role                 ENUM('VIEWER','ADMIN','SUPER_ADMIN') NOT NULL DEFAULT 'VIEWER',

  -- Account status. New accounts start DISABLED and must be activated deliberately.
  status               ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'DISABLED',
  must_change_password TINYINT(1)   NOT NULL DEFAULT 1,     -- 1 = forced change at next sign-in (provisioned or reset); 0 for the setup-page account

  -- Brute-force protection (per account; the API also rate-limits per IP).
  failed_login_count   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until         DATETIME(6)  NULL,                   -- UTC; NULL = not locked

  -- Session revocation without a sessions table: every admin token carries this number, and the
  -- server rejects tokens whose number no longer matches. Incremented on sign-out-everywhere,
  -- password change, disable, role change and lock-out.
  session_version      INT UNSIGNED NOT NULL DEFAULT 0,

  password_changed_at  DATETIME(6)  NOT NULL,               -- UTC
  last_login_at        DATETIME(6)  NULL,                   -- UTC; no IP address or device stored
  disabled_at          DATETIME(6)  NULL,                   -- UTC
  disabled_reason      VARCHAR(64)  NULL,                   -- short code, e.g. offboarded | lockout | security
  created_by           BIGINT       NULL,                   -- the admin who provisioned it; NULL for the first account (setup page) and script-created ones
  created_at           DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at           DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),

  PRIMARY KEY (id),
  UNIQUE KEY uk_aha_email (email),
  KEY idx_aha_status (status),

  -- Self-reference only (this new table to itself). Never references `users`.
  CONSTRAINT fk_aha_created_by FOREIGN KEY (created_by) REFERENCES auctionhub_admins (id) ON DELETE SET NULL,

  CONSTRAINT chk_aha_email_lower   CHECK (CAST(email AS BINARY) = CAST(LOWER(TRIM(email)) AS BINARY)),
  CONSTRAINT chk_aha_email_shape   CHECK (email LIKE '_%@_%._%' AND email NOT LIKE '% %'),
  CONSTRAINT chk_aha_name          CHECK (CHAR_LENGTH(TRIM(full_name)) >= 2),
  CONSTRAINT chk_aha_bcrypt        CHECK (CHAR_LENGTH(password_hash) = 60 AND password_hash LIKE '$2_$1_$%'),
  CONSTRAINT chk_aha_must_change   CHECK (must_change_password IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='AuctionHub Admin Panel accounts - independent of the shared account table - provisioned only with owner approval';

-- -------------------------------------------------------------------------------------
-- NOT PART OF THIS MIGRATION. These are permission changes, which need their own explicit approval.
-- When approved, the dedicated admin sign-in account (ADMIN_DB_USER; never root/hado) would need exactly:
--
--   GRANT SELECT, INSERT, UPDATE ON aquection_db.auctionhub_admins TO '<admin_db_user>'@'<host>';
--
-- <admin_db_user> is ADMIN_DB_USER: a NEW account used only for admin sign-in. The application refuses
-- hado, root, DB_USER and AUTH_DB_USER here.
--
-- No DELETE: accounts are disabled, never deleted, by the application. No access to `users` is
-- needed for admin sign-in.
-- -------------------------------------------------------------------------------------
