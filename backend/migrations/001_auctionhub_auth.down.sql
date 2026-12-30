-- =====================================================================================
-- Migration 001_auctionhub_auth  (DOWN / rollback)
-- Status: PREPARED, NOT EXECUTED.
--
-- Removes only the tables created by the UP script (revised 28 Dec 2026). Existing tables, including `users`,
-- are not touched. Effect: every AuctionHub sign-in session stops working. Accounts already created in
-- `users` are NOT removed; removing them would need a separate, explicitly approved step.
--
-- Run as: a DBA account with DROP on this table.
-- =====================================================================================

DROP TABLE IF EXISTS auctionhub_registrations;
DROP TABLE IF EXISTS auctionhub_refresh_tokens;
