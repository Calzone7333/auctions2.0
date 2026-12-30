-- =====================================================================================
-- Migration 004_auctionhub_payments  (UP)
-- Status: DRAFT, NOT EXECUTED on the shared database. Run only after owner + DBA approval.
--
-- What it does: creates TWO new tables owned by AuctionHub (Auctions2.0) for Razorpay subscription payments.
--   auctionhub_payment_orders   one row per checkout; also the record of the access period a payment bought
--   auctionhub_payment_events   one row per processed Razorpay webhook event (duplicate protection)
-- It does not alter, reference, lock or write any existing table. In particular the other application's
-- `payments` and `users` tables are untouched: user_id holds users.id WITHOUT a foreign key, so payment
-- records can never block, or be removed by, a change the other application makes to a user.
--
-- Razorpay ids are case-sensitive, so those columns use ascii_bin (the default collation ignores case).
-- All times are UTC. No card, UPI, bank, email or phone data is stored, and no webhook body.
--
-- Run as: a DBA account with CREATE on aquection_db (NOT the application user).
-- Grants for the application account: docs/sql/auctionhub_pay.grants.sql
-- Verify: SELECT TABLE_NAME FROM information_schema.TABLES
--           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'auctionhub\_payment\_%';   -> 2 rows
-- Rollback: 004_auctionhub_payments.down.sql (destroys payment records: export them first)
-- =====================================================================================

CREATE TABLE auctionhub_payment_orders (
  id                  BIGINT       NOT NULL AUTO_INCREMENT,
  receipt             VARCHAR(40)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,  -- our public order id, sent to Razorpay as "receipt"
  user_id             BIGINT       NOT NULL,                -- users.id of the buyer (no foreign key, see above)
  plan_id             VARCHAR(32)  NOT NULL,                -- plan as approved when the order was made
  plan_name           VARCHAR(60)  NOT NULL,
  duration_months     SMALLINT     NOT NULL,
  amount_paise        BIGINT       NOT NULL,                -- set by the server from the approved plan
  currency            CHAR(3)      NOT NULL,
  mode                ENUM('test','live') NOT NULL,         -- Razorpay mode of the key that created the order
  status              ENUM('creating','created','attempt_failed','paid','create_failed') NOT NULL DEFAULT 'creating',
  razorpay_order_id   VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NULL,
  razorpay_payment_id VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NULL,      -- set once, when paid
  confirmed_by        ENUM('verify','webhook') NULL,        -- which path confirmed the payment first
  failure_code        VARCHAR(64)  NULL,                    -- last failed attempt (Razorpay error code only)
  paid_at             DATETIME(6)  NULL,
  access_starts_at    DATETIME(6)  NULL,                    -- the Premium period this payment granted
  access_ends_at      DATETIME(6)  NULL,
  created_at          DATETIME(6)  NOT NULL,
  updated_at          DATETIME(6)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahpo_receipt (receipt),
  UNIQUE KEY uk_ahpo_rzp_order (razorpay_order_id),
  UNIQUE KEY uk_ahpo_rzp_payment (razorpay_payment_id),
  KEY idx_ahpo_user (user_id, mode, status),
  CONSTRAINT chk_ahpo_amount CHECK (amount_paise > 0),
  CONSTRAINT chk_ahpo_months CHECK (duration_months BETWEEN 1 AND 60),
  -- A row is "paid" exactly when it carries the payment and the access period: never half of it.
  CONSTRAINT chk_ahpo_paid CHECK (
    (status = 'paid' AND razorpay_order_id IS NOT NULL AND razorpay_payment_id IS NOT NULL AND confirmed_by IS NOT NULL
      AND paid_at IS NOT NULL AND access_starts_at IS NOT NULL AND access_ends_at > access_starts_at)
    OR (status <> 'paid' AND razorpay_payment_id IS NULL AND confirmed_by IS NULL
      AND paid_at IS NULL AND access_starts_at IS NULL AND access_ends_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE auctionhub_payment_events (
  id                  BIGINT       NOT NULL AUTO_INCREMENT,
  event_id            VARCHAR(80)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,  -- x-razorpay-event-id
  event_type          VARCHAR(40)  NOT NULL,                -- payment.captured | order.paid | payment.failed
  razorpay_order_id   VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  razorpay_payment_id VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome             VARCHAR(32)  NOT NULL,                -- granted, already_paid, attempt_failed, amount_mismatch, ...
  received_at         DATETIME(6)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahpe_event (event_id),
  KEY idx_ahpe_order (razorpay_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
