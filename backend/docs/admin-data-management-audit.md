# Admin panel: data management audit

Date: 26 Dec 2026. This is an audit only: no code, database, permission or switch was changed.

**Method**
- I read the code: the admin routes in `src/admin/admin.routes.js`, the write schemas, the admin pages and routes, the public site's config files and `Home.jsx`.
- I ran one read-only query against the live database (`information_schema` only, in a READ ONLY session) to list the real tables and columns.

## 1. What the database actually holds

| Table | Relevant columns |
|---|---|
| `auctions` | title, bank_name, city_name, locality, location, property_type, reserve_price, emd_amount, bid_increment, auction_date, auction_end_date, emd_last_date, inspection_date, is_active, image_url, notice_url, description, contact fields, created_at, updated_at, property_id |
| `auction_images` / `auction_notices` | extra photo and notice links for an auction |
| `blogs` | title, content, excerpt, author, category, image_url, is_featured, read_time |
| `users`, `payments`, `user_saved_auctions` | accounts, payment history, saved listings |
| `flyway_schema_history` | belongs to the other (Spring) app |

**What is not in the database:**
- There is no table for categories, banks, cities or locations, auction status, homepage content, featured listings, or subscription plans and prices.
- `auctions` has no `status`, `category` or `is_featured` column.
- Bank, city and type are free text typed into each auction (live: 172 distinct banks, 60 cities and 183 property types among active listings).

## 2. Two things that limit every section today

1. **Writes are switched off.** Add and Edit for auctions, photos, notices and blogs are built and tested on the local test database. In production they stay off until all of these are in place:
   - `ADMIN_PANEL_APPROVED`
   - `ADMIN_WRITES_APPROVED`
   - the `auctionhub_writer` account
   - migration 002 (admin accounts)
   - the other app owner's confirmation

   The steps are in `production-database-activation.md`.
2. **Delete is disabled on purpose**, in the interface, the API (405) and the planned database grants (no DELETE). Instead, a listing is removed from the public site by setting **Listed = off** (`is_active = 0`).

## 3. Section by section

### 3.1 Auction listings (property, vehicles, machinery, gold)

| Question | Answer |
|---|---|
| Connected to the database? | **Yes.** It reads and writes `auctions`, `auction_images` and `auction_notices`. |
| Add / edit / delete? | **Add: yes**, `POST /api/admin/auctions`. **Edit: yes**, `PATCH /api/admin/auctions/:id`, with a conflict check if someone else edited first. **Photos and notices:** add and replace links. **Delete: no, by design.** "Listed" on/off hides or shows a listing. |
| Public site updates automatically? | **Yes.** Public pages read the same table. The cache is cleared after each write, and the end-to-end test shows an edit appearing on the public API. |
| Hard-coded? | Nothing in the records themselves. Whether a listing counts as property, vehicle, machinery or gold is decided in code (see 3.2). |
| Missing APIs? | None for add and edit. All of these are switched off in production (section 2). |

### 3.2 Categories

| Question | Answer |
|---|---|
| Connected to the database? | **Only indirectly.** There is no category table. The 10 categories come from code: keyword rules in `backend/src/utils/auctionMapper.js` read each auction's free-text `property_type`. |
| Add / edit / delete? | **No.** The admin Categories page is read-only: names and live counts. An admin can only change one auction's `property_type`, which may move it into a different category. |
| Public site updates automatically? | Counts, yes, because they're computed live. The category list, names, icons and descriptions don't. |
| Hard-coded? | **Yes:** the rules in `auctionMapper.js`, plus the menus and labels in `frontend/src/config/taxonomy.js` (property categories, vehicle and machinery types, Gold) and the navigation in `frontend/src/config/site.js`. |
| Missing APIs? | **Yes:** there's no API to create, rename or reorder categories. `GET /api/catalog` (built earlier) returns the categories and counts, but the public site doesn't call it yet. |

### 3.3 Banks and lenders

| Question | Answer |
|---|---|
| Connected to the database? | **Only indirectly.** There is no bank table. Banks are the distinct `bank_name` values in `auctions`. |
| Add / edit / delete? | **No.** The admin Banks and bank detail pages are read-only lists and counts. A bank name can only be typed per auction. |
| Public site updates automatically? | Yes. Filters and counts come from live data (`/api/auctions/filters`, `/api/catalog/facets`). |
| Hard-coded? | No bank names in code. But there's no bank logo, contact or address field anywhere. Spelling variants of one bank (for example "SBI" and "State Bank of India") show up as separate banks. |
| Missing APIs? | **Yes:** there's no bank management API, and no "rename or merge a bank across all listings" action. |

### 3.4 Locations (cities)

| Question | Answer |
|---|---|
| Connected to the database? | **Only indirectly.** These are the distinct `city_name` / `locality` values in `auctions`. |
| Add / edit / delete? | **No** separate management. They're set per auction in the Add and Edit forms. |
| Public site updates automatically? | Yes. The city filter and the "Cities" figure are computed live. |
| Hard-coded? | No city list in code. The hero line "Chennai & Tamil Nadu" is fixed text. |
| Missing APIs? | **Yes:** there's no location management API, and no rename or merge across listings. |

### 3.5 Auction status (upcoming / live / completed)

| Question | Answer |
|---|---|
| Connected to the database? | **Calculated, not stored.** There's no status column. Status comes from `auction_date` and `auction_end_date` compared with the current time in IST (`statusSql` in `services/auctionQuery.js`). |
| Add / edit / delete? | **Indirectly.** Changing the auction or end date in Edit changes the status. Listed on/off hides or shows the listing. There is no manual "mark completed" or "cancelled" setting. |
| Public site updates automatically? | **Yes.** Status changes on its own as dates pass, with no admin action needed. |
| Hard-coded? | Only the rule itself, in code. |
| Missing APIs? | A manual status override (for example, cancelled or postponed) would need a new column, which is a schema change. |

### 3.6 Homepage

| Part | Source | Admin-managed? |
|---|---|---|
| Statistics (upcoming, next 7 days, cities, banks) | Live: `/api/auctions/stats` | Automatic. They follow the data and can't be edited. |
| Category tiles and counts | Counts live; names, icons and text in `taxonomy.js` | No |
| Featured listings | **Picked automatically:** upcoming listings with a photo, soonest first (`/api/auctions/featured`) | **No.** There's no featured flag on `auctions` and no API to pin a listing. |
| Upcoming, latest, machinery and vehicles, gold tabs | Live listing queries | Automatic, following the listings |
| Hero heading and text, "Why", "How it works" steps, benefits | **Fixed text in `Home.jsx`** | No |
| Pricing preview | `frontend/src/config/pricing.js`: no prices, "Contact us for subscription details" | No |
| Blogs (`is_featured` exists in `blogs`) | Admin can add and edit blogs and mark them featured | Yes in the admin, but **the public site has no blog page**, so blogs don't appear anywhere yet. |

Missing: a homepage content store (no table), a featured-listing flag or API, and a public blog page.

### 3.7 Pricing (plans, prices, durations, features)

| Question | Answer |
|---|---|
| Connected to the database? | **No.** There's no plans table. `users.account_type` (FREE / PREMIUM) and `plan_expiry_date` record what a user has. `payments` records past payments (₹999 ×27, ₹2,499 ×2), which are history, not a price list. |
| Add / edit / delete? | **No.** The admin Subscriptions and Payments pages are read-only. |
| Public site updates automatically? | No. The Pricing page reads `frontend/src/config/pricing.js`. The backend `GET /api/pricing` reads `backend/config/pricing.json`, which doesn't exist, and stays off while `PRICING_APPROVED=false`. |
| Hard-coded? | **Yes.** Plan names, durations and the features list are in `frontend/src/config/pricing.js`. Prices are empty, so the page shows "Price on request". |
| Missing APIs? | **Yes:** there's no admin API to manage plans. Doing it would need either a new table (a schema change, so it needs your approval) or an admin-edited approved file (simpler, but a file on the server, not the database). |

## 4. Summary

| Area | In the database | Admin add / edit / delete | Public site follows | Hard-coded parts | Missing |
|---|---|---|---|---|---|
| Auction listings | Yes | Add ✔ Edit ✔ Delete ✘ (by design) | Yes | Category rules | Nothing (switched off in production) |
| Categories | Derived | ✘ (read-only) | Counts only | Rules, names, menus | Category store and API |
| Banks | Derived | ✘ (read-only) | Yes | – | Bank store, rename/merge API |
| Locations | Derived | ✘ | Yes | Hero region text | Location store, rename/merge API |
| Status | Calculated from dates | Via dates only | Yes, automatic | The rule | Manual override (needs a column) |
| Homepage | Stats and listings yes; text no | ✘ | Stats and listings yes | Hero, why, steps, benefits, tiles | Featured flag, content store, blog page |
| Pricing | No | ✘ | No | Plans and features | Plans store and admin API |

## 5. What could be done, for your decision (nothing started)

**A. No database change needed:**
1. Wire the public navigation and category tiles to `GET /api/catalog`, so the labels and counts come from the API instead of `taxonomy.js` (the other session's files).
2. Add a public blog page, so the blogs admins write actually appear.
3. **Bulk rename/merge for banks and cities**: an admin action that UPDATEs `bank_name` / `city_name` on every matching auction, behind the same write switches.
4. Read-only admin views of the category rules, so admins can see why a listing lands in a category.

**B. Needs new tables or columns (a schema change, so it needs your approval and the other app owner's):**
5. `auctionhub_categories` (name, slug, keywords, order, icon): admin-managed categories instead of code rules.
6. `auctionhub_banks` (canonical name, aliases, logo, contact): real bank management.
7. A featured flag (a new `auctionhub_featured` table holding auction ids, without touching `auctions`): pin homepage listings.
8. `auctionhub_site_content` (key → text): editable hero, steps and benefits text.
9. `auctionhub_plans` (name, duration, price, features, approved by/on): admin-managed pricing. It still follows the `PRICING_APPROVED` rule.
10. A manual status column (cancelled, postponed): this would change `auctions`, which the other app also uses, so it's the least advisable option.

Every item in B adds new `auctionhub_*` tables and leaves the shared tables alone, except item 10. Nothing above has been started, and all switches stay off.
