-- =====================================================================================
-- Migration 004_auctionhub_payments  (DOWN / rollback)
-- Status: DRAFT, NOT EXECUTED.
--
-- WARNING: this destroys the record of who paid and what access they bought. Export both tables first, and never
-- run it once real payments exist without the owner's approval. No other table is touched.
--
-- Run as: a DBA account with DROP on these tables.
-- =====================================================================================

DROP TABLE IF EXISTS auctionhub_payment_events;
DROP TABLE IF EXISTS auctionhub_payment_orders;
