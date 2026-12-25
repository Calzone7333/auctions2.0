-- =====================================================================================
-- Migration 003_auctionhub_password_resets  (UP)
-- Status: PREPARED, NOT EXECUTED. NOT part of the sign-in/registration activation.
--
-- Needed only when password reset by email is approved and turned on. Today it is switched off in code
-- (src/auth/features.js) and also needs AWS SES. Moved out of migration 001 on 25 Dec 2026.
--
-- What it does: creates ONE new AuctionHub table for password-reset links (only SHA-256 hashes are stored),
-- kept separate from the other app's users.reset_password_token column. It does not alter or write to any
-- existing table.
--
-- Run as: a DBA account with CREATE and REFERENCES on aquection_db (NOT the application user).
-- Grant to add at the same time (docs/dba-requirements.md):
--   GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_password_resets TO '<auth_db_user>'@'localhost';
-- Verify: SELECT TABLE_NAME FROM information_schema.TABLES
--           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auctionhub_password_resets';   -> 1 row
-- Rollback: 003_auctionhub_password_resets.down.sql
-- =====================================================================================

-- Password reset links, kept separate from the other app's users.reset_password_token column.
CREATE TABLE IF NOT EXISTS auctionhub_password_resets (
  id          BIGINT      NOT NULL AUTO_INCREMENT,
  user_id     BIGINT      NOT NULL,
  token_hash  CHAR(64)    NOT NULL,
  expires_at  DATETIME(6) NOT NULL,          -- UTC, created_at + 30 minutes
  used_at     DATETIME(6) NULL,
  created_at  DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahpr_token_hash (token_hash),
  KEY idx_ahpr_user (user_id),
  CONSTRAINT fk_ahpr_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
