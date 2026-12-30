-- 006_auctionhub_default_plans (DOWN). Removes a default plan only while it is exactly as it was added (version 1).
-- A plan an admin has edited stays. Payment orders keep their own copy of the plan they bought.
DELETE FROM auctionhub_pricing_plans
 WHERE slug IN ('1-month', '3-months', '6-months', '1-year') AND version = 1 AND created_by IS NULL;
