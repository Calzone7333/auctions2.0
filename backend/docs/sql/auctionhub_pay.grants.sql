-- ============================================================================================================
-- FOR DBA REVIEW. NOT EXECUTED on the shared database. Needs the owner's written approval and migrations 004 and 007 first.
--
-- Restricted account for Razorpay payments (PAY_DB_USER). It can reach AuctionHub's own two payment tables, plus READ
-- three columns of users (id, account_type, plan_expiry_date: a running Premium period the other application gave, so a
-- purchase starts after it). Decision 28 Dec 2026: the shared users table is never written by payments.
--  * no write to users, no access to payments, auctions or any other table; no server-wide or schema-wide privilege;
--  * no DELETE and no DDL; webhook events can be added and read but never changed;
--  * the buyer, plan, amount, currency and mode of an order cannot be changed after it is created.
-- The app checks SHOW GRANTS and keeps payments off if the account has anything more (src/payments/paymentsDb.js).
-- tests/payments.db.test.js applies these exact statements (database and account names swapped) locally.
-- ============================================================================================================

CREATE USER 'auctionhub_pay'@'localhost' IDENTIFIED BY '<STRONG_RANDOM_PASSWORD>';

GRANT SELECT, INSERT, UPDATE (`status`, `razorpay_order_id`, `razorpay_payment_id`, `confirmed_by`, `failure_code`,
                              `paid_at`, `access_starts_at`, `access_ends_at`, `refunded_paise`,
                              `refunded_at`, `updated_at`)
      ON `aquection_db`.`auctionhub_payment_orders` TO 'auctionhub_pay'@'localhost';
GRANT SELECT, INSERT ON `aquection_db`.`auctionhub_payment_events` TO 'auctionhub_pay'@'localhost';
GRANT SELECT (`id`, `account_type`, `plan_expiry_date`) ON `aquection_db`.`users` TO 'auctionhub_pay'@'localhost';
