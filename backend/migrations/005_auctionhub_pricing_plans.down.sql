-- 005_auctionhub_pricing_plans (DOWN). Removes only the plans table. Payment orders keep their own copy of each plan.
DROP TABLE IF EXISTS auctionhub_pricing_plans;
