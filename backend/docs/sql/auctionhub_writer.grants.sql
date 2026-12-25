-- ============================================================================================================
-- FOR DBA REVIEW. NOT EXECUTED. Do not run without the owner's written approval AND the other application's
-- owner confirming (docs/admin-add-edit-plan.md §7): public ID generation, caching, re-import behaviour, and
-- permission for AuctionHub to modify shared `auctions` and `blogs` records.
--
-- Restricted writer account for the AuctionHub admin panel's Add and Edit (never `hado`, never root).
--  * Column-level INSERT/UPDATE: MySQL itself refuses changes to id, property_id (on update), created_at and
--    created_by_email (on update), and to any column not listed.
--  * NO DELETE on any table. NO privileges on users, payments, user_saved_auctions, flyway_schema_history or
--    auctionhub_*. NO server-wide (*.*) or schema-wide (db.*) privileges, NO GRANT OPTION.
--  * The app checks SHOW GRANTS at runtime and refuses to write if any of this is not true (src/admin/writerDb.js).
--
-- The same statements (database name swapped) are applied to the LOCAL test database by scripts/testdb.mjs, so
-- tests/admin.writes.db.test.js proves these grants are sufficient for every Add/Edit and refuse everything else.
-- Replace <STRONG_RANDOM_PASSWORD> with a generated secret; put it only in backend/.env as DB_WRITE_PASSWORD.
-- ============================================================================================================

CREATE USER 'auctionhub_writer'@'localhost' IDENTIFIED BY '<STRONG_RANDOM_PASSWORD>';

-- auctions: read (needed for WHERE id = ? AND updated_at = ?), add, and edit whitelisted columns
GRANT SELECT ON `aquection_db`.`auctions` TO 'auctionhub_writer'@'localhost';
GRANT INSERT (`property_id`, `title`, `bank_name`, `city_name`, `property_type`, `reserve_price`, `auction_date`, `is_active`,
              `auction_end_date`, `emd_amount`, `bid_increment`, `emd_last_date`, `inspection_date`, `description`, `locality`,
              `location`, `area`, `facing`, `ownership`, `possession`, `bank_contact_details`, `contact_officer`,
              `contact_number`, `borrower_name`, `image_url`, `notice_url`, `created_at`, `created_by_email`, `updated_at`)
      ON `aquection_db`.`auctions` TO 'auctionhub_writer'@'localhost';
GRANT UPDATE (`title`, `bank_name`, `city_name`, `property_type`, `reserve_price`, `auction_date`, `is_active`, `auction_end_date`,
              `emd_amount`, `bid_increment`, `emd_last_date`, `inspection_date`, `description`, `locality`, `location`, `area`,
              `facing`, `ownership`, `possession`, `bank_contact_details`, `contact_officer`, `contact_number`,
              `borrower_name`, `image_url`, `notice_url`, `updated_at`)
      ON `aquection_db`.`auctions` TO 'auctionhub_writer'@'localhost';

-- auction_images / auction_notices: add a link, change a link (rows are addressed by auction_id + current URL)
GRANT SELECT, INSERT (`auction_id`, `image_url`), UPDATE (`image_url`) ON `aquection_db`.`auction_images` TO 'auctionhub_writer'@'localhost';
GRANT SELECT, INSERT (`auction_id`, `notice_url`), UPDATE (`notice_url`) ON `aquection_db`.`auction_notices` TO 'auctionhub_writer'@'localhost';

-- blogs: add and edit (created_at is set on insert only)
GRANT SELECT ON `aquection_db`.`blogs` TO 'auctionhub_writer'@'localhost';
GRANT INSERT (`title`, `content`, `is_featured`, `author`, `category`, `read_time`, `excerpt`, `image_url`, `created_at`)
      ON `aquection_db`.`blogs` TO 'auctionhub_writer'@'localhost';
GRANT UPDATE (`title`, `content`, `is_featured`, `author`, `category`, `read_time`, `excerpt`, `image_url`)
      ON `aquection_db`.`blogs` TO 'auctionhub_writer'@'localhost';

-- Verify afterwards (expected: exactly the lines above, plus GRANT USAGE ON *.*):
-- SHOW GRANTS FOR 'auctionhub_writer'@'localhost';
