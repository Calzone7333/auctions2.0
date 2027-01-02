-- AuctionHub admin panel: read-only account for the admin insight pages.
-- STATUS: DRAFT FOR DBA REVIEW. NOT EXECUTED. Do not run without the owner's explicit approval.
-- Prepared 25 Dec 2026.
--
-- Why: the admin insight pages (plans, payments, saved auctions) read three tables that the
-- public read account `auctionhub_ro` (dba-requirements.md §2.1) must never see. This keeps
-- them on a separate account, so `auctionhub_ro` stays limited to the public auction tables.
--
-- The app uses this account when ADMIN_READ_DB_USER is set (src/admin/adminReadDb.js: SHOW GRANTS
-- allowlist, SESSION READ ONLY, refusal of hado/root). Until then the insight pages read through
-- DB_USER; once DB_USER is auctionhub_ro, they answer 503 ADMIN_DATA_UNAVAILABLE. Nothing else breaks.
--
-- Deliberately absent:
--   * INSERT, UPDATE, DELETE, and DDL on any table;
--   * payments.customer_name, customer_email and customer_phone (never shown in the admin panel);
--   * users.email, password_hash, full_name, phone_number;
--   * auctionhub_admins, auctionhub_refresh_tokens and flyway_schema_history;
--   * any schema-wide or server-wide privilege, and WITH GRANT OPTION.
--
-- W1 applies here too: use 'localhost' only if the app reaches MySQL through the tunnel or on
-- the DB host. Never '%'.

CREATE USER 'auctionhub_admin_ro'@'localhost' IDENTIFIED BY '<STRONG_RANDOM_PASSWORD>';

-- Plans page: counts by plan type and expiry month.
GRANT SELECT (`id`, `account_type`, `plan_expiry_date`)
      ON `aquection_db`.`users` TO 'auctionhub_admin_ro'@'localhost';

-- Payments page: amounts, status, and dates. Order and payment IDs are shown only as a 4-character
-- tail or a yes/no flag. Customer contact columns are excluded.
GRANT SELECT (`id`, `amount`, `currency`, `status`, `description`, `created_at`, `order_id`, `payment_id`, `user_id`)
      ON `aquection_db`.`payments` TO 'auctionhub_admin_ro'@'localhost';

-- Saved-auctions page: counts per auction.
GRANT SELECT (`user_id`, `auction_id`)
      ON `aquection_db`.`user_saved_auctions` TO 'auctionhub_admin_ro'@'localhost';

-- Saved-auctions page joins to the listing title, type, city, bank and status.
GRANT SELECT (`id`, `title`, `property_type`, `city_name`, `bank_name`, `is_active`)
      ON `aquection_db`.`auctions` TO 'auctionhub_admin_ro'@'localhost';

-- Purchases on this site. Only after migrations 004 and 007 (MySQL refuses a grant on a missing table or column).
-- The buyer is an account id; no name, email or phone is stored in these tables.
GRANT SELECT (`id`, `receipt`, `user_id`, `plan_name`, `duration_months`, `amount_paise`, `currency`, `mode`, `status`,
              `razorpay_order_id`, `razorpay_payment_id`, `confirmed_by`, `failure_code`, `paid_at`, `access_starts_at`,
              `access_ends_at`, `refunded_paise`, `refunded_at`, `created_at`)
      ON `aquection_db`.`auctionhub_payment_orders` TO 'auctionhub_admin_ro'@'localhost';
GRANT SELECT (`id`, `event_type`, `mode`, `razorpay_order_id`, `razorpay_payment_id`, `outcome`, `received_at`)
      ON `aquection_db`.`auctionhub_payment_events` TO 'auctionhub_admin_ro'@'localhost';

-- Recommended: ALTER USER 'auctionhub_admin_ro'@'localhost' WITH MAX_USER_CONNECTIONS 5;
-- Auctions2.0 members (migration 008) and their saved auctions (migration 011), added 31 Dec 2026 for the
-- member-data correction: counts only (id), never names, emails or phones. Needs separate approval before production.
GRANT SELECT (`id`)
      ON `aquection_db`.`auctionhub_users` TO 'auctionhub_admin_ro'@'localhost';
GRANT SELECT (`user_id`, `auction_id`)
      ON `aquection_db`.`auctionhub_saved_auctions` TO 'auctionhub_admin_ro'@'localhost';

-- Verify: SHOW GRANTS FOR 'auctionhub_admin_ro'@'localhost';
--         should show USAGE plus the 6 grants above, and nothing else.
-- Rollback: DROP USER 'auctionhub_admin_ro'@'localhost';
