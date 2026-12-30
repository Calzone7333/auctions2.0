-- =====================================================================================
-- Migration 001_auctionhub_auth  (UP)
-- Status: PREPARED, NOT EXECUTED. Run only after owner + DBA approval.
--
-- What it does: creates TWO new tables owned by AuctionHub: auctionhub_refresh_tokens (sign-in sessions) and
-- auctionhub_registrations (which accounts Auctions2.0 registered; added 28 Dec 2026).
-- Revised 25 Dec 2026 (minimum-change plan): the password-reset table moved to migration 003, because password
-- reset stays off until separately approved. (Earlier: the email-verification table was removed.)
-- It does not alter, lock for long, or write to any existing table.
--
-- Impact on the other application: none on its tables or columns. Adding the foreign key takes a brief
-- metadata lock on `users` (16 rows today, well under a second). ON DELETE CASCADE means that if the other
-- app deletes a user, that user's AuctionHub sessions are removed too.
--
-- Run as: a DBA account with CREATE and REFERENCES on aquection_db (NOT the application user).
-- Verify: SELECT TABLE_NAME FROM information_schema.TABLES
--           WHERE TABLE_SCHEMA = DATABASE()
--             AND TABLE_NAME IN ('auctionhub_refresh_tokens', 'auctionhub_registrations');   -> 2 rows
-- Rollback: 001_auctionhub_auth.down.sql
-- =====================================================================================

-- Refresh tokens (sessions): rotation + reuse detection by family. Only hashes are stored.
CREATE TABLE IF NOT EXISTS auctionhub_refresh_tokens (
  id                BIGINT       NOT NULL AUTO_INCREMENT,
  user_id           BIGINT       NOT NULL,
  family_id         CHAR(36)     NOT NULL,   -- one per sign-in; all rotations share it
  token_hash        CHAR(64)     NOT NULL,   -- SHA-256 of the random token
  remember_me       TINYINT(1)   NOT NULL DEFAULT 0,
  expires_at        DATETIME(6)  NOT NULL,   -- UTC, this token
  family_expires_at DATETIME(6)  NOT NULL,   -- UTC, absolute limit for the whole sign-in
  created_at        DATETIME(6)  NOT NULL,
  used_at           DATETIME(6)  NULL,       -- set when rotated; reuse after this = theft signal
  revoked_at        DATETIME(6)  NULL,
  revoked_reason    VARCHAR(32)  NULL,       -- logout | logout_all | reuse_detected | password_reset
  user_agent        VARCHAR(255) NULL,       -- for the "active sessions" list; no IP address stored
  password_fp       CHAR(16)     NOT NULL,   -- first 16 hex of SHA-256(users.password_hash) at sign-in: a password
                                             -- changed by EITHER application ends this sign-in at its next refresh
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahrt_token_hash (token_hash),
  KEY idx_ahrt_user (user_id),
  KEY idx_ahrt_family (family_id),
  KEY idx_ahrt_expires (expires_at),
  CONSTRAINT fk_ahrt_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Accounts created by Auctions2.0's own registration. A record only: it does not affect sign-in, because email
-- verification is optional (owner's decision 29 Dec 2026).
-- Written in the SAME transaction as the users INSERT, so a row here always means "registered in Auctions2.0".
CREATE TABLE IF NOT EXISTS auctionhub_registrations (
  user_id           BIGINT       NOT NULL,
  registered_at     DATETIME(6)  NOT NULL,   -- UTC
  code_sent_at      DATETIME(6)  NOT NULL,   -- UTC, registration time, then the last OPTIONAL verification email (one a minute)
  PRIMARY KEY (user_id),
  CONSTRAINT fk_ahreg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
