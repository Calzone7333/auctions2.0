# Madras Auction: database-driven navigation and listings

**Prepared:** 26 Dec 2026. Read-only inspection of `aquection_db` (SELECT only; no records changed, no switches touched, nothing deployed).
**Audience:** the owner, and the session wiring the public frontend.

## 1. What the database can and can't provide

- **Auctions are the only business data for listings.** The tables are `auctions`, `auction_images`, `auction_notices`, `blogs`, `users`, `payments`, `user_saved_auctions` and `flyway_schema_history`.
- **There is no category, sub-category, bank, location or pricing table.**
  - Category = derived from the free-text `auctions.property_type` by the shared rules in `backend/src/utils/auctionMapper.js` (`CATEGORY_RULES`, `CATEGORY_GROUPS`). "Dynamic categories" means the API exposes those rules with live counts, and a rule with no rows is reported unavailable. A brand-new kind of asset appears under "Other" until a rule is added.
  - Banks, cities and property types = distinct values of `bank_name`, `city_name` and `property_type`.
  - Status = computed from `auction_date` and `auction_end_date`.
- **Live counts** (listed auctions, 26 Dec 2026): 11,587 in total.

| Hub | Listed | Upcoming | Categories |
|---|---|---|---|
| Property | 11,459 | 120 | apartments 6,026 · houses 3,168 · land 1,870 · commercial 320 · industrial 67 · agricultural 8 |
| Machinery & Vehicles | 98 | **0** | machinery 79 · vehicles 19 (all recorded as "Car") |
| Gold | **1** | **0** | gold 1 |
| (outside the hubs) | 29 | | other |

Consequences:
- Machinery & Vehicles and Gold have **no upcoming auctions**. Their pages must default to `status=all`, or show an empty state; otherwise they look empty.
- Vehicle sub-types such as Two Wheelers, Trucks and Buses **don't exist in the data**. Only "Car" does. Sub-types must come from the data (`types` below), not from fixed keyword lists.

## 2. Pricing: what the data actually says

- There is no plans or prices table. Plan state is `users.account_type` (FREE 13 · PREMIUM 2 · not set 1) plus `users.plan_expiry_date`.
- `payments` holds orders placed in the other application, all with the description "Premium Membership upgrade":
  - **₹999** × 27 orders (Feb–Jul 2026);
  - **₹2,499** × 2 orders (Jul–Nov 2026).
- The public site's `frontend/src/config/pricing.js` shows **₹1,200 / ₹2,000 / ₹3,500 / ₹6,000**, copied from another website. **That doesn't match what the shared application charges**, so it must not be published as-is.
- Plan durations can't be derived safely from the data, so no duration is assumed.

**Owner decision (26 Dec 2026):** show no specific prices until the official Madras Auction rates are confirmed.
- Don't use ₹999 or ₹2,499 from the payment records, and don't copy ₹1,200–₹6,000 from the reference site.
- The Pricing page and the homepage preview show the plan structure, verified features only, and "Contact us for subscription details" (public-site session).
- The endpoint stays **switched off**: `PRICING_APPROVED` defaults to false and answers `{ "available": false, "reason": "not_approved" }` without reading any file.

**Implemented solution:** `GET /api/pricing` serves plans only when `PRICING_APPROVED=true` **and** from an owner-approved file, `backend/config/pricing.json`, or the path in `PRICING_CONFIG_FILE`.
- The file must name who approved the prices and when.
- Any invalid field rejects the whole file.
- With no file, the API answers `{ "available": false }` and the site says pricing isn't published.
- No file exists today. **The owner must decide the prices**: probably the other application's ₹999 / ₹2,499 plans, with their durations.

## 3. Feature status

| Area | Before | Now |
|---|---|---|
| Listings, search, pagination, sort (`/api/auctions`) | Dynamic | unchanged |
| Featured, latest, upcoming and per-hub homepage sections | Dynamic (`/api/auctions`, `/featured`) | unchanged |
| Banks and locations pages; city and bank filter options | Dynamic (`/api/auctions/filters`) | unchanged |
| Category counts on hub pages | Dynamic (`/api/auctions/stats`) | unchanged |
| Navigation hubs and category names, descriptions, structure | **Hard-coded** in `frontend/src/config/taxonomy.js` (and `NAV` in `site.js`) | **API added:** `GET /api/catalog`. Frontend wiring is with the public-site session. |
| Vehicle and machinery sub-types | **Hard-coded keyword lists** (`VEHICLE_TYPES`, `MACHINERY_TYPES`) that don't match the data | **API added:** `types` per category in `/api/catalog`. Frontend wiring pending. |
| Filters scoped to a hub (banks and cities that actually have machinery, …), property types, status counts, price range | **Missing**: filter options were global | **API added:** `GET /api/catalog/facets` |
| Subscription prices | **Hard-coded** in `config/pricing.js`, and different from the database's orders | **API added:** `GET /api/pricing` (owner-approved file only). Prices pending the owner's decision. |
| Budget bands (`data/categories.js`) | Fixed UI ranges | Acceptable as UI ranges. Facets now return the real `price` min and max if they should adapt. |
| Mock data in production code | None found | — |
| Hard-coded banks, cities or listing counts in the frontend | None found | — |

## 4. New endpoints (public, read-only, rate-limited)

### `GET /api/catalog` (cached 5 min; admin saves clear the cache)

```json
{ "hubs": [ { "slug": "property", "name": "Property", "category": "property",
              "count": 11459, "upcoming": 120, "live": 0, "past": 10710, "tbc": 629, "available": true,
              "categories": [ { "slug": "apartments", "name": "Apartments & Flats", "count": 6026, "upcoming": 54,
                                "live": 0, "past": 5651, "tbc": 321, "available": true,
                                "types": [ { "value": "Flat", "label": "Flat", "count": 3112 }, … ] }, … ],
              "groups": [ { "slug": "residential", "name": "Residential", "categories": ["apartments","houses"],
                            "count": 9194, "upcoming": 93, "available": true } ] },
            { "slug": "machinery-vehicles", … }, { "slug": "gold", … } ],
  "otherCategories": [ { "slug": "other", … } ],
  "totals": { "count": 11587, "upcoming": 120, "live": 0, "past": 10824, "tbc": 643 },
  "generatedAt": "…" }
```

(Real output from the live database, 26 Dec 2026; arrays shortened with "…".)

- `hub.category` is the value to pass as `category=` to `/api/auctions`.
- `available: false` means no listed auctions: hide the entry, or show it disabled.

### `GET /api/catalog/facets?<same parameters as /api/auctions>` (cached 1 min)

```json
// GET /api/catalog/facets?category=residential&city=Chennai (status defaults to upcoming): real output, shortened
{ "total": 35,
  "statuses":      [ { "value": "upcoming", "label": "Upcoming", "count": 35 }, { "value": "live", "label": "Live now", "count": 0 },
                     { "value": "past", "label": "Past", "count": 2837 }, { "value": "tbc", "label": "Date TBC", "count": 127 },
                     { "value": "all", "label": "All", "count": 2999 } ],
  "categories":    [ { "value": "apartments", "label": "Apartments & Flats", "count": 25 }, … ],
  "cities":        [ { "value": "Chennai", "label": "Chennai", "count": 35 }, … ],
  "banks":         [ { "value": "Union Bank of India", "label": "Union Bank of India", "count": 7 }, … ],
  "propertyTypes": [ { "value": "Flat and Floor", "label": "Flat and Floor", "count": 25 }, … ],
  "possession":    [ { "value": "physical", "label": "Physical", "count": 1 } ],
  "price": { "min": 1290000, "max": 61382265 }, "generatedAt": "…" }
```

How the counts work:
- `total` equals `/api/auctions` `meta.total` for the same parameters, because both use the same query builder. `page`, `limit` and `sort` are ignored.
- Each dimension ignores its own filter, so an option's count is the number of results choosing it would give.
- Category options stay within the selected hub.

Property types:
- `propertyTypes` lists the stored spellings; case variants are merged.
- `/api/auctions` has no `propertyType` filter yet. Adding it is a one-line change in `auctionQuery.js` and `auction.schemas.js` (public-site session's files), proposed but not made. Until then, use `q=<type>`, which also matches other text fields.

### `GET /api/pricing` (cached 5 min)

- Plans come from `auctionhub_pricing_plans` (migration 005, managed in Admin → Pricing plans). Every plan that is enabled AND visible is shown, whatever `PRICING_APPROVED` says; `PRICING_APPROVED` only allows buying (`checkoutAvailable`). With nothing to show: `"pricing_not_setup"` (table missing, migration 005 not applied), `"no_plans"` (no plan enabled and visible) or `"unavailable"` (database error). See [`src/pricing/pricing.config.js`](../src/pricing/pricing.config.js).
- When configured: `currency`, `taxNote`, `plans[{ id, name, durationMonths, priceInr, description, accountType, perMonthInr, bestValue }]`, `includes`, `terms`, `free`, `approvedOn`.
- `checkoutAvailable` is always `false`: there is no payment flow in this site.

## 5. Verification

| Check | Result |
|---|---|
| Live database (read-only, 11 cases: each hub, residential + Chennai, search + bank, price range, past vehicles, and single city/bank/category options) | facets total = `/api/auctions` total in **11 / 11** |
| Local MySQL end-to-end: catalogue and hub totals = listings; every city option count = listings; a newly published auction counted immediately; pricing unavailable without a file | pass |
| Unit tests: hubs from the shared rules, unavailable categories kept, spelling variants merged, facet scoping, parameter validation, pricing file refusals | pass |
| Full suites | backend 357/357 · frontend 128/128 |

## 6. Remaining work

| # | Item | Owner |
|---|---|---|
| 1 | Wire the frontend to `/api/catalog`, `/api/catalog/facets` and `/api/pricing`, and remove the hard-coded parts of `taxonomy.js`, `pricing.js`, the keyword sub-types and `NAV`. Keep only UI text such as icons, descriptions and SEO copy, keyed by slug, with a neutral fallback for unknown slugs. Default Machinery & Vehicles and Gold to `status=all`. | Public-site session |
| 2 | Optional: a `propertyType` filter on `/api/auctions` (§4) | Public-site session |
| 3 | **Confirm the official subscription rates.** Then: write `backend/config/pricing.json` with approval details, and set `PRICING_APPROVED=true`. Until then, no prices are shown anywhere. | Owner |
