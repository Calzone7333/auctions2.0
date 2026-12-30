-- Migration 007_auctionhub_payment_mode_refunds  (DOWN). NOT run anywhere.
-- Deletes the refund amounts and dates and the event modes. Never run it once a real refund has been recorded:
-- a refunded order would give Premium again. Orders and events themselves stay.

ALTER TABLE auctionhub_payment_events DROP COLUMN mode;
ALTER TABLE auctionhub_payment_orders DROP CHECK chk_ahpo_refund, DROP COLUMN refunded_at, DROP COLUMN refunded_paise;
