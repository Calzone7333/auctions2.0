-- =====================================================================================
-- Migration 007_auctionhub_payment_mode_refunds  (UP)
-- Status: applied to the LOCAL auctionhub_dev only. NOT run on aquection_db; needs the owner's separate approval.
--
-- What it does, on AuctionHub's own two payment tables (migration 004) only:
--   auctionhub_payment_events   + mode: whether the event came from Razorpay Test or Live Mode
--   auctionhub_payment_orders   + refunded_paise: total refunded so far; + refunded_at: when it became a FULL refund
--                                 (a fully refunded order no longer gives Premium)
-- No existing AuctionBank table is read, changed or locked. Run it after 004, before the first payment if possible.
-- If event rows already exist, their mode is copied from their order.
--
-- MySQL commits each ALTER at once. If it stops half-way, compare with the verify query before running anything again.
-- Verify: SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
--           AND ((TABLE_NAME = 'auctionhub_payment_events' AND COLUMN_NAME = 'mode')
--             OR (TABLE_NAME = 'auctionhub_payment_orders' AND COLUMN_NAME IN ('refunded_paise', 'refunded_at')));   -> 3 rows
-- Then run the updated grants: docs/sql/auctionhub_pay.grants.sql, dba-requirements.md 2.2, auctionhub_admin_ro.grants.sql.
-- Rollback: 007_auctionhub_payment_mode_refunds.down.sql (loses refund records: never after a real refund)
-- =====================================================================================

ALTER TABLE auctionhub_payment_orders
  ADD COLUMN refunded_paise BIGINT NOT NULL DEFAULT 0 AFTER access_ends_at,
  ADD COLUMN refunded_at DATETIME(6) NULL AFTER refunded_paise,
  ADD CONSTRAINT chk_ahpo_refund CHECK (
    refunded_paise BETWEEN 0 AND amount_paise
    AND (status = 'paid' OR refunded_paise = 0)
    AND ((refunded_at IS NOT NULL) = (refunded_paise = amount_paise)));

ALTER TABLE auctionhub_payment_events
  ADD COLUMN mode ENUM('test','live') NULL AFTER event_type;

UPDATE auctionhub_payment_events AS e
  JOIN auctionhub_payment_orders AS o ON o.razorpay_order_id = e.razorpay_order_id
   SET e.mode = o.mode;

ALTER TABLE auctionhub_payment_events
  MODIFY COLUMN mode ENUM('test','live') NOT NULL;
