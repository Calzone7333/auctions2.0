-- 006_auctionhub_default_plans (UP). PREPARED, NOT EXECUTED on any shared database. Needs the owner's approval; run after 005.
--
-- Adds the four default subscription plans to auctionhub_pricing_plans. They are ordinary rows from then on: a
-- SUPER_ADMIN edits, hides or disables them in the admin panel (Admin -> Pricing plans).
--
-- Safe to run again: a plan is added only when no row has its slug. An existing row is never changed, so an admin's
-- edits (price, text, hidden, disabled) always win. Slugs are permanent and plans are never deleted, so a default
-- plan can't come back after an admin has switched it off.
--
-- The plans are added DISABLED and HIDDEN: a SUPER_ADMIN checks and publishes them in the admin panel. Selling
-- additionally needs PRICING_APPROVED=true and the payment settings (docs/payments.md). No subscription, payment or
-- user row is touched. The features list only what Premium really gives (owner's decision 29 Dec 2026).
--
-- The discount is not stored: it is always worked out from original_price_inr and price_inr.
-- Run as: a DBA account with INSERT and SELECT on the table. Times are IST, like the admin panel's writes.
INSERT INTO auctionhub_pricing_plans
  (slug, name, description, price_inr, original_price_inr, duration_months, features, badge, sort_order, is_enabled, is_visible, version, created_at, updated_at)
SELECT d.slug, d.name, NULL, d.price_inr, d.original_price_inr, d.duration_months,
       JSON_ARRAY(
         'Full auction details',
         'Sale notices',
         'Past auction information',
         'One-time payment, no auto-renewal'),
       d.badge, d.sort_order, 0, 0, 1, t.ist, t.ist
  FROM (          SELECT '1-month'  AS slug, '1 Month'  AS name, 1200 AS price_inr, 1500 AS original_price_inr, 1 AS duration_months, NULL AS badge, 10 AS sort_order
        UNION ALL SELECT '3-months', '3 Months', 2000,  3500,  3, NULL,           20
        UNION ALL SELECT '6-months', '6 Months', 3500,  6000,  6, 'Most Popular', 30
        UNION ALL SELECT '1-year',   '1 Year',   6000, 12000, 12, NULL,           40) AS d
 CROSS JOIN (SELECT CONVERT_TZ(UTC_TIMESTAMP(6), '+00:00', '+05:30') AS ist) AS t
 WHERE NOT EXISTS (SELECT 1 FROM auctionhub_pricing_plans AS p WHERE p.slug = CONVERT(d.slug USING ascii) COLLATE ascii_bin);
