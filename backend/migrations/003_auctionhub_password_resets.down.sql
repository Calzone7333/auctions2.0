-- =====================================================================================
-- Migration 003_auctionhub_password_resets  (DOWN / rollback)
-- Status: PREPARED, NOT EXECUTED.
--
-- Removes only the password-reset table: pending reset links stop working. No existing table is touched.
--
-- Run as: a DBA account with DROP on this table.
-- =====================================================================================

DROP TABLE IF EXISTS auctionhub_password_resets;
