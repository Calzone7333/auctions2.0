-- 005_auctionhub_pricing_plans (UP). PREPARED, NOT EXECUTED. Needs the owner's approval before it runs anywhere shared.
--
-- Subscription plans managed from the Auctions2.0 admin panel and shown on the public Pricing page.
-- One NEW table; nothing that exists is altered and no row is written (the four default plans come from migration 006; an admin adds and edits the rest).
--
-- Why a new table: aquection_db has no plans table. The other application (AuctionBank) hard-codes its three prices in
-- its React page and lets the browser send the amount; users.account_type / plan_expiry_date only record the result.
--
-- slug       is the plan's permanent id: payment orders (migration 004) store it with a copy of the name, months and
--            amount charged, so later edits here never change an order or a subscription already bought.
-- is_enabled a disabled plan is never shown and can't be bought, whatever is_visible says.
-- is_visible an enabled plan can be kept ready but off the Pricing page.
-- version    optimistic locking: an edit must name the version it was made from (two admins can't overwrite each other).
-- No DELETE: plans are disabled, never removed (orders refer to them by slug).
CREATE TABLE IF NOT EXISTS auctionhub_pricing_plans (
  id              BIGINT        NOT NULL AUTO_INCREMENT,
  slug            VARCHAR(32)   CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name            VARCHAR(60)   NOT NULL,
  description     VARCHAR(300)  NULL,
  price_inr       INT UNSIGNED  NOT NULL,                  -- whole rupees, as charged
  original_price_inr INT UNSIGNED NULL,                    -- struck-through price; NULL = no discount shown
  duration_months SMALLINT      NOT NULL,
  features        JSON          NOT NULL,                  -- array of short strings shown as a checklist
  badge           VARCHAR(30)   NULL,                      -- e.g. "Most popular"
  sort_order      SMALLINT      NOT NULL DEFAULT 0,
  is_enabled      TINYINT(1)    NOT NULL DEFAULT 0,
  is_visible      TINYINT(1)    NOT NULL DEFAULT 0,
  version         INT UNSIGNED  NOT NULL DEFAULT 1,
  created_by      BIGINT        NULL,                      -- auctionhub_admins.id (no foreign key: admins are never deleted)
  updated_by      BIGINT        NULL,
  created_at      DATETIME(6)   NOT NULL,                  -- IST, like the other admin writes
  updated_at      DATETIME(6)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahpp_slug (slug),
  KEY idx_ahpp_public (is_enabled, is_visible, sort_order),
  CONSTRAINT chk_ahpp_price CHECK (price_inr BETWEEN 1 AND 10000000),
  CONSTRAINT chk_ahpp_original CHECK (original_price_inr IS NULL OR (original_price_inr > price_inr AND original_price_inr <= 10000000)),
  CONSTRAINT chk_ahpp_months CHECK (duration_months BETWEEN 1 AND 60),
  CONSTRAINT chk_ahpp_features CHECK (JSON_TYPE(features) = 'ARRAY')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
