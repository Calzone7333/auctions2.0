-- Grants for migration 005 (auctionhub_pricing_plans). PREPARED FOR DBA REVIEW, NOT EXECUTED.
-- Run after the migration, for the two accounts that already exist (docs/dba-requirements.md §2.1, auctionhub_writer.grants.sql).

-- Public Pricing page and checkout amounts: read only.
GRANT SELECT ON `aquection_db`.`auctionhub_pricing_plans` TO 'auctionhub_ro'@'localhost';

-- Admin panel (SUPER_ADMIN only, through the admin writer account): add and edit plans. No DELETE; slug is never updated.
GRANT SELECT ON `aquection_db`.`auctionhub_pricing_plans` TO 'auctionhub_writer'@'localhost';
GRANT INSERT (`slug`, `name`, `description`, `price_inr`, `original_price_inr`, `duration_months`, `features`, `badge`, `sort_order`,
              `is_enabled`, `is_visible`, `version`, `created_by`, `updated_by`, `created_at`, `updated_at`)
      ON `aquection_db`.`auctionhub_pricing_plans` TO 'auctionhub_writer'@'localhost';
GRANT UPDATE (`name`, `description`, `price_inr`, `original_price_inr`, `duration_months`, `features`, `badge`, `sort_order`,
              `is_enabled`, `is_visible`, `version`, `updated_by`, `updated_at`)
      ON `aquection_db`.`auctionhub_pricing_plans` TO 'auctionhub_writer'@'localhost';
