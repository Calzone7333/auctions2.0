# Admin Panel: Add and Edit, table-wise plan

**Status (25 Dec 2026):**
- **Built and tested against a separate local test database. Switched OFF.**
- Owner decisions:
  1. Writes only for signed-in ADMIN and SUPER_ADMIN; the preview never writes.
  2. Scope: auctions, images, notices and blogs.
  3. Writer SQL prepared for the DBA ([sql/auctionhub_writer.grants.sql](sql/auctionhub_writer.grants.sql)), not run.
  4. Audit designed ([admin-audit-design.md](admin-audit-design.md)); table not created.
  5. Shared-database writes stay off until the other application's owner confirms.
- No migrations, accounts, grants or data changes have been made on `aquection_db`.
- Endpoints: [admin-panel.md §3.0](admin-panel.md).
**Inspected:** 25 Dec 2026, read-only (`SHOW CREATE TABLE`, `information_schema`, `SHOW GRANTS`, aggregate counts; no personal values read).
**Builds on:** [admin-management-plan.md](admin-management-plan.md) (roles §4, write list §5). This document narrows it to Add and Edit, with Delete off everywhere.

---

## 1. Facts that shape the plan

1. **The database is shared with a live application.** The other app, Spring/Hibernate with Flyway baseline v1 (27 Jul 2026), created 268 auctions in the last 30 days, most recently on 9 Dec 2026. Every insert or update we make appears on its site too. It may also overwrite our edits if it re-imports. Its owner should confirm both points before writes go live.
2. **The only MySQL accounts are `root`, `hado` and `debian-sys-maint`.** `hado` has every privilege on the server, `WITH GRANT OPTION`. A restricted writer account doesn't exist yet (§4).
3. **Nobody can sign in to the admin panel yet.** `auctionhub_admins` (migration 002) isn't created. The development preview has no identity (`id: null`), so it can't record who made a change. Writes therefore need real admin sign-in; see decision 1.
4. **There are no triggers, routines, views or column defaults.** The app has to set `created_at`, `updated_at` and `is_active` itself.
5. **The public site reads live from the database.** Only in-process caches sit in front of it: filters and stats (5 min), placeholder images (10 min), and admin figures (1–5 min). A successful write clears them, so the change shows on the next page load.

## 2. Table-wise report

Legend:
- **Add**: required on Add (optional fields in brackets).
- **Edit**: editable through Edit.
- **RO**: always read-only.
- **Perm**: minimum grant for the writer account.

### 2.1 Auctions → `auctions` (11,588 rows, shared) — **Add and Edit**

| Column | Type | Add | Edit | Rule |
|---|---|:-:|:-:|---|
| `id` | bigint PK auto | — | RO | Assigned by MySQL |
| `property_id` | varchar(255) UNIQUE, all filled | server-generated | RO | Public ID used in `/properties/:id`. Existing format is a 4-letter bank prefix plus 11 digits (`PROP…` 5,667, `CANA…` 1,087, …). `propertyIdFor` matches AuctionBank's AuctionController rule: first 4 letters, 1–3 letters padded with X (`SBI` → `SBIX`), no letters → `PROP`. Generated only for new auctions inside `createAuctionCore`, with a retry on a UNIQUE clash; existing IDs are never changed. |
| `title` | text | ✓ | ✓ | 5–255 characters (the longest existing title is 105) |
| `bank_name` | text | ✓ | ✓ | ≤120 (existing max 64); suggested from the bank list |
| `city_name` | text | ✓ | ✓ | ≤80; suggested from the city list |
| `property_type` | text | ✓ | ✓ | Chosen from the existing categories, or "Other" free text ≤255 |
| `reserve_price` | decimal(38,2) | ✓ | ✓ | > 0, ≤ ₹10,000 Cr, 2 decimals |
| `auction_date` | datetime(6) | ✓ | ✓ | IST; can't be in the past on Add |
| `is_active` | bit(1) NOT NULL | ✓ (default **off** = unlisted) | ✓ (publish/unpublish) | Listing is an explicit, confirmed choice |
| `auction_end_date` | datetime(6) | (✓) | ✓ | ≥ auction date |
| `emd_amount`, `bid_increment` | decimal(38,2) | (✓) | ✓ | > 0; EMD ≤ reserve price |
| `emd_last_date`, `inspection_date` | datetime(6) | (✓) | ✓ | ≤ auction date |
| `description` | text | (✓) | ✓ | ≤20,000 characters (existing max 10,070); plain text |
| `locality`, `location`, `area`, `facing`, `ownership`, `possession` | text | (✓) | ✓ | ≤255 each |
| `bank_contact_details`, `contact_officer`, `contact_number` | text | (✓) | ✓ | Bank-side contacts from the sale notice, not customer data; phone format checked |
| `borrower_name` | text | (✓) | ✓ | Printed in the public sale notice. The public site shows it only behind its details gate. |
| `image_url`, `notice_url` | text | (✓) | ✓ | Link only: a `/uploads/…` path or `https://` on the media host (§5, no uploads) |
| `created_at` | datetime(6) | server: now (IST) | RO | |
| `created_by_email` | varchar(255) | server: the signed-in admin's email | RO | Never taken from the browser |
| `updated_at` | datetime(6) | server: now | server: now | Also the edit-conflict check (below) |

**Relationships:**
- `auction_images.auction_id` and `auction_notices.auction_id` → `auctions.id` (FK).
- `user_saved_auctions.auction_id` → `auctions.id` (no FK).
- Add and Edit don't touch these tables, except as in §2.2.

**Statements:**
- Add: `INSERT INTO auctions (whitelisted columns) VALUES (…)`, retried with a new `property_id` if it hits a duplicate key.
- Edit: `UPDATE auctions SET <changed whitelisted columns>, updated_at = ? WHERE id = ? AND updated_at = ?`. If 0 rows change, it returns **409** "changed by someone else, reload".

**Existing bad data:**
- 52 rows end before they start, and 216 have the EMD deadline after the auction date.
- A cross-field rule is checked only when one of its own fields is edited. Unrelated edits to those rows still save, with a warning shown.

**Perm:**
- `SELECT` on the table.
- `INSERT (every column above except id)`.
- `UPDATE (every Edit column above, plus updated_at)`.
- Column-level grants, so MySQL itself refuses changes to `id`, `property_id`, `created_at` and `created_by_email` on update.

### 2.2 Images and notices → `auction_images` (163), `auction_notices` (2,252) — **Add and Edit**

| Column | Type | Add | Edit | RO |
|---|---|:-:|:-:|:-:|
| `auction_id` | bigint NOT NULL, FK → auctions.id | ✓ (from the auction page) | — | ✓ |
| `image_url` / `notice_url` | text | ✓ | ✓ | — |

- **No primary key and no order column.** A row can only be addressed as (auction_id, old URL). Today there's one row per auction and no duplicates.
- Edit uses `UPDATE … SET image_url = ? WHERE auction_id = ? AND image_url = ? LIMIT 1`.
- Add refuses a URL that's already attached to the same auction.
- Today each row mirrors `auctions.image_url` / `notice_url`. When the main image changes and a matching row exists, both are updated in one transaction.
- **Perm:**
  - `SELECT`
  - `INSERT (auction_id, image_url)`
  - `UPDATE (image_url)`
  - the same for notices with `notice_url`

### 2.3 Blogs → `blogs` (0 rows, shared) — **Add and Edit**

| Column | Type | Add | Edit | Rule |
|---|---|:-:|:-:|---|
| `id` | bigint PK auto | — | RO | |
| `title` | varchar(255) NOT NULL | ✓ | ✓ | 5–255 |
| `content` | text | ✓ | ✓ | ≤60,000 bytes; plain text or Markdown, rendered escaped |
| `is_featured` | bit(1) NOT NULL | ✓ (default off) | ✓ | |
| `author`, `category`, `read_time` | varchar(255) | (✓) | ✓ | `read_time` filled automatically from the word count |
| `excerpt` | text | (✓) | ✓ | ≤500 |
| `image_url` | **varchar(255)** | (✓) | ✓ | Link only, ≤255 |
| `created_at` | datetime(6) | server: now | RO | |

- **Gaps:**
  - No `updated_at`, so the edit-conflict check compares the full previous values.
  - No draft or published flag, so a saved post is live wherever the other app shows blogs. AuctionHub's public site has no blog page.
  - No slug.
- **Perm:** `SELECT`, `INSERT (all columns except id)`, `UPDATE (all columns except id, created_at)`.

### 2.4 Modules that stay read-only

| Module | Table(s) | Why no Add/Edit | Missing for it |
|---|---|---|---|
| Users | `users` (16) | Your requirement 9: no changes to user accounts. Holds password hashes and tokens. | — |
| Saved auctions | `user_saved_auctions` (5) | The user's own data | — |
| Subscriptions | `users.account_type`, `plan_expiry_date` | Requirement 9 | Plan tables, if plans are ever managed (old plan D4) |
| Payments | `payments` (29) | Requirement 9; only Razorpay should change status | — |
| Banks | derived from `auctions.bank_name` | No table. Renaming a bank would rewrite thousands of shared rows. | `auctionhub_banks` and alias tables (old plan D3, option B) |
| Categories | derived from `auctions.property_type` | Same | `auctionhub_categories` and alias tables (D3) |
| Dashboard, Reports | all of the above | Computed | — |
| Admin accounts | `auctionhub_admins` (**does not exist**) | Owned by the admin-sign-in session; needs migration 002 | Migration 002, account G1 |
| Flyway history | `flyway_schema_history` | The other app's | never |

**Delete** stays off in three layers:
1. No DELETE privilege on any table.
2. No DELETE route.
3. The UI button stays disabled.

Unpublishing (`is_active = 0`) hides an auction without removing it.

## 3. How a write is protected (same for every module)

1. **Signed-in admin with role ADMIN or SUPER_ADMIN**, checked on the server from the session. VIEWER gets 403. The development preview never writes: its routes stay GET-only.
2. **Approval switch** `ADMIN_WRITES_APPROVED` (default off). Off → 503.
3. **CSRF token plus Origin check**, and a SameSite=Strict cookie.
4. **Strict zod schemas:** unknown fields are rejected, so read-only columns can't be sent. Every value is a bound parameter.
5. **Transaction** for each change. Optional audit row in the same transaction (§5).
6. **Write rate limit** for each admin.
7. **After saving:**
   - clear the server caches, so the public site and dashboard pick up the change on the next load;
   - refetch the edited record and its list in the admin UI;
   - show a success toast that links to the public page.

**UI for every form:**
- required markers and inline errors;
- a disabled Save while sending, with a spinner;
- a confirm dialog that lists the changed fields (and says when "listed" makes it public on both sites);
- success and error messages;
- 409 handling that offers a reload.

## 4. Restricted writer account (proposed, not created)

The DBA creates the account; neither I nor the app will create it. Name, for example: `auctionhub_writer`@`localhost`.

```sql
GRANT SELECT ON aquection_db.auctions TO 'auctionhub_writer'@'localhost';
GRANT INSERT (property_id, title, bank_name, city_name, property_type, reserve_price, auction_date, is_active,
              auction_end_date, emd_amount, bid_increment, emd_last_date, inspection_date, description, locality,
              location, area, facing, ownership, possession, bank_contact_details, contact_officer, contact_number,
              borrower_name, image_url, notice_url, created_at, created_by_email, updated_at)
      ON aquection_db.auctions TO 'auctionhub_writer'@'localhost';
GRANT UPDATE (title, bank_name, city_name, property_type, reserve_price, auction_date, is_active, auction_end_date,
              emd_amount, bid_increment, emd_last_date, inspection_date, description, locality, location, area, facing,
              ownership, possession, bank_contact_details, contact_officer, contact_number, borrower_name, image_url,
              notice_url, updated_at)
      ON aquection_db.auctions TO 'auctionhub_writer'@'localhost';
GRANT SELECT, INSERT (auction_id, image_url),  UPDATE (image_url)  ON aquection_db.auction_images  TO 'auctionhub_writer'@'localhost';
GRANT SELECT, INSERT (auction_id, notice_url), UPDATE (notice_url) ON aquection_db.auction_notices TO 'auctionhub_writer'@'localhost';
GRANT SELECT, INSERT (title, content, is_featured, author, category, read_time, excerpt, image_url, created_at),
              UPDATE (title, content, is_featured, author, category, read_time, excerpt, image_url)
      ON aquection_db.blogs TO 'auctionhub_writer'@'localhost';
-- Nothing on users, payments, user_saved_auctions, flyway_schema_history or auctionhub_*. No DELETE anywhere.
```

**The app's checks on this account:**
- At startup it reads `SHOW GRANTS` and refuses to enable writes if the account:
  - is `hado`;
  - has any server-wide privilege;
  - has `DELETE`, DDL or `GRANT OPTION`;
  - can reach `users` or `payments`.
- It uses its own pool. The existing read pool stays read-only.
- Moving the read pool off `hado` to a SELECT-only account is recommended separately.

## 5. Missing schema and open requirements

| # | Gap | Effect | Proposal |
|---|---|---|---|
| M1 | No `auctionhub_admins` (migration 002 prepared, not run) | No one can sign in, so no writer identity | Run 002, create account G1, provision the first SUPER_ADMIN (peer session's area) |
| M2 | No audit table | No record of who changed what | `auctionhub_admin_audit` (new table, existing tables untouched), or as a fallback an append-only server log file |
| M3 | Media tables have no PK or order | Rows addressed by URL match; no reordering | Accept as is (no ALTER of shared tables) |
| M4 | No upload storage; files live in `/uploads` on the media host | Forms take a path or link, not a file | Uploads need access to that server; separate decision |
| M5 | `property_id` generation rule unknown | Risk of a format the other app rejects | Ask its owner; until then, bank prefix plus 11 random digits, retried on duplicate key |
| M6 | `blogs` has no draft flag, `updated_at` or slug | Posts go live on save; conflicts checked by value | Accept, or add `auctionhub_blog_meta` later |
| M7 | Banks and categories have no tables | No Add/Edit for them | Old plan D3 (option B) if wanted |
| M8 | Unknown caching and re-import behaviour of the other app | Our edits may show late there, or be overwritten | Ask its owner |

## 6. Testing

| Kind | Where | Needs approval |
|---|---|---|
| Unit and API tests with mocks: roles, switch, CSRF, validation, read-only fields rejected, 409, no DELETE route, cache cleared, SQL whitelist (no DELETE/DDL, only allowed tables and columns) | local | No |
| Frontend tests: forms, confirm dialog, loading, success/error, 409, refresh | local | No |
| Persistence test on a **throwaway local MySQL**, using a copy of these 4 tables' DDL with no real data | your machine | No (it isn't `aquection_db`) |
| Live check on `aquection_db`: one test auction, created unlisted, edited, then unlisted again. With Delete off, **it stays in the table.** | shared DB | **Yes**, separately |

## 7. Decisions needed

1. **Who can write:**
   - **(a) Recommended:** signed-in ADMIN/SUPER_ADMIN only. Needs M1.
   - **(b)** The no-login development preview writing to the shared live database. Not recommended: no identity, and it's an auth bypass on production data.
2. **Scope:** auctions, images and notices, and blogs, as in §2.1–2.3. Everything else stays read-only?
3. **Writer account:** approve §4 for the DBA to create (you share the password via `.env`; I never see it typed into chat).
4. **Audit:** table M2, or the log-file fallback?
5. **The other app's owner:** confirm M5 and M8, and that AuctionHub may write to `auctions` and `blogs`.
6. **Build now with mocks?** I can build everything in §2–3 and §6 rows 1–3 right away, with `ADMIN_WRITES_APPROVED` off and no database changes, while 1–5 are settled.
