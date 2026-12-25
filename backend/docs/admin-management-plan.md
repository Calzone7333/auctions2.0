# AuctionHub Admin Management System: implementation plan

**Audience:** the site owner (decisions), the DBA (database work), and developers.
**Status (25 Dec 2026):** this is a **plan**. Nothing in it has been built beyond what already exists, and no database write has been made. Every write listed in §5 waits for your explicit approval.
**Based on:** a read-only inspection of `aquection_db` on 25 Dec 2026 (`information_schema`, `SHOW GRANTS`, row counts and aggregate figures only; no personal data was printed) and the current code.

---

## 1. What exists today

### 1.1 Database (`aquection_db`, shared with another live application)

| Table | Rows | What it holds | Notes that matter for admin features |
|---|---|---|---|
| `auctions` | 11,588 | All auction listings (11,587 published, 1 unpublished) | `is_active` is the publish flag. Bank, city, category (`property_type`) are **free text**. All rows were created through the other application (`created_by_email` is set on every row). `property_id` is unique |
| `auction_images` | 163 | Extra photos: `auction_id`, `image_url` | **No id column.** Paths are relative (served from `MEDIA_BASE_URL`). FK to `auctions.id` with no cascade |
| `auction_notices` | 2,252 | Sale-notice PDFs: `auction_id`, `notice_url` | Same as images: no id column, relative paths, FK without cascade |
| `users` | 16 | Customer accounts (7 `ADMIN`, 9 `USER` in the other app's terms) | Plan data lives here: `account_type` FREE/PREMIUM and `plan_expiry_date` (2 PREMIUM users, both with an expiry). Also `blocked`, two sets of lock-out columns, verification and reset tokens |
| `payments` | 29 | Razorpay orders (`order_…`), INR, 26 Feb–27 Nov 2026 | **All 29 have status `created` and no `payment_id`**: none is recorded as paid. Amounts look like paise (99,900 and 249,900, i.e. ₹999 and ₹2,499). Description is always "Premium Membership upgrade". Holds customer name, email and phone |
| `user_saved_auctions` | 5 | Saved listings (2 users) | No id column; FK on `user_id` only, none on `auction_id` |
| `blogs` | 0 | Blog posts (title, content, author, category, image, featured) | Table exists, empty |
| `flyway_schema_history` | 1 | The other app's migration history (baseline, 27 Jul 2026) | **The other app manages this schema with Flyway**; any change we make must not break its migrations |

**Not present:** any table for subscriptions, plans, plan prices, invoices, refunds, banks, categories, notifications, settings, admin audit, or admin accounts (`auctionhub_admins` is prepared as migration 002 but **not created**). No views, triggers or stored routines.

**Database account:** the app currently connects as `hado`, which has **every privilege on the server, including GRANT**. It is allowed only because reads run in a `READ ONLY` session (`DB_ALLOW_PRIVILEGED_USER`). **No write feature may ever run as `hado`.** Each write module needs a restricted MySQL account limited to exactly the tables and columns it changes (§5.3).

### 1.2 Admin Panel code (built, switched off)

| Area | State |
|---|---|
| Admin sign-in (`src/adminAuth`, `/api/admin/auth`) | Email + password against `auctionhub_admins`, HttpOnly session cookie, CSRF, lock-out, forced first password change, provisioning script. Off until migration 002 and its prerequisites are approved |
| Panel API (`src/admin`, `/api/admin`) | **Read-only** (anything but GET → 405). Dashboard, auctions (list, filter, sort, details, CSV), banks and bank details, categories, reports, user counts. User directory exists but is **off** (your decision, 25 Dec 2026) |
| Panel UI (`frontend/src/admin`) | All of the above, plus profile, settings and change password |
| Tests | Backend 212, frontend 90; mocks only |

---

## 2. Module-by-module plan

Legend for **Data**: ✅ works on existing data · 🟡 existing data, but needs a write approval (§5) · 🔴 needs a new table or an outside system.

### 2.1 Dashboard
| | |
|---|---|
| Data | ✅ `auctions`, `auction_images`, `auction_notices`, aggregate `users` counts. 🟡 payments and plan figures (aggregates only) once §2.5 is approved |
| Exists | Cards, status chart, top banks and cities, monthly trend, recent changes, date filter, user counts |
| Add | Payment and plan tiles (orders created this period, PREMIUM accounts, expiring in 30 days); "admin activity" feed from the audit table (§3, needs 🔴 `auctionhub_admin_audit`) |
| API | `GET /api/admin/dashboard` (extend) |
| Writes | none |

### 2.2 Auction management
| | |
|---|---|
| Data | ✅ list, search, filter, view (exists). 🟡 add, edit, publish, unpublish and delete all write to `auctions`, a table the other app also writes |
| CRUD | **Create:** `INSERT auctions` (+ optional media rows); `property_id` unique, `created_by_email` = admin email. **Edit:** `UPDATE auctions` on a whitelisted set of columns. **Publish / unpublish:** `UPDATE auctions SET is_active = 1/0`. **Delete:** see below |
| Delete policy (recommended) | **Unpublish instead of delete** for normal use. Hard delete only for `SUPER_ADMIN`, only for listings created by AuctionHub admins, in one transaction: delete `auction_images` and `auction_notices` rows, then `user_saved_auctions` rows for that id (no FK protects them), then the auction. Every hard delete is written to the audit log with a snapshot of the row first |
| Concurrency | Edits send the `updated_at` they loaded; the UPDATE matches on it (`WHERE id = ? AND updated_at = ?`), so an edit made meanwhile by the other app is never overwritten silently (409 Conflict) |
| API | `POST /api/admin/auctions` · `PATCH /api/admin/auctions/:id` · `POST /api/admin/auctions/:id/publish` · `POST /api/admin/auctions/:id/unpublish` · `DELETE /api/admin/auctions/:id` (SUPER_ADMIN) · bulk `POST /api/admin/auctions/bulk` {action: publish/unpublish, ids ≤ 100} |
| Pages | Auctions (exists, add "New auction", row actions, bulk bar) · Auction details (exists, add Edit/Publish/Unpublish/Delete with confirm dialogs) · **new** Auction form (create/edit, validation, preview) |
| Decision needed | The other application imports these listings. Ask its owner whether it **overwrites** rows on re-import. If it does, AuctionHub edits would be lost, and edits may need to happen in that app instead |

### 2.3 User management
| | |
|---|---|
| Data | ✅ counts (exists). 🟡 the list and profiles show personal data, so they need **your reversal of the 25 Dec decision** (`ADMIN_USER_DIRECTORY_APPROVED`). 🟡 account-status changes write to `users`, which the other app also uses |
| Read | List with search/filters (exists, switched off), profile: name, email, phone, plan, expiry, verified, blocked, saved auctions, payments (from `payments.user_id`) |
| Changes (recommended set) | **Block / unblock** (`users.blocked`), **clear lock-out** (reset both lock column pairs). **Not** recommended: editing name/email/phone (customer's own data, belongs to their account page), changing `users.role` (it means something in the other app; AuctionHub admins live in `auctionhub_admins`), deleting users (payments and saved auctions reference them; the other app may depend on them) |
| API | `GET /api/admin/users`, `/users/:id` (exist) · `POST /api/admin/users/:id/block` · `/unblock` · `/unlock` |
| Pages | Users (exists) · User details (exists; add status actions, payments tab, plan tab) |
| Decision needed | The other app owns these accounts. Agree with its owner that blocking in AuctionHub is meant to block there too (it is the same row) |

### 2.4 Subscription management
| | |
|---|---|
| What exists | **No subscription or plan tables.** A "subscription" today is only `users.account_type` (FREE/PREMIUM) + `users.plan_expiry_date`. There is no plan list, no price list, no start date, no history. The public Membership page says no premium plan is published and no payment is taken |
| ✅ possible now | A **derived, read-only view**: PREMIUM accounts with their expiry, "expires in N days", "expired but still PREMIUM", FREE accounts. Report of plan status counts |
| 🟡 with approval | Manually extend or end a plan: `UPDATE users SET account_type = ?, plan_expiry_date = ?` (SUPER_ADMIN, with reason, audited) |
| 🔴 needs new tables | Plans with prices and durations (`auctionhub_plans`), subscription history (`auctionhub_subscriptions`: user, plan, start, end, source payment, status), so that renewals and expiry have a record. **Not designed further until you confirm the business rules** (plan names, prices, durations, grace period, who may grant a plan free) |
| API | `GET /api/admin/subscriptions` (derived) · later `POST /api/admin/users/:id/plan` · later plan CRUD |
| Pages | **new** Subscriptions (derived list + filters + CSV) · later Plans |

### 2.5 Payment management
| | |
|---|---|
| Data | ✅ `payments` (29 rows). 🟡 contains customer name, email and phone, so the same privacy decision as the user directory applies |
| Important finding | **No payment is recorded as completed**: all 29 are Razorpay orders in status `created`, with no `payment_id`. Either payments were never completed, or the payment confirmation (webhook/verification) is handled elsewhere and never written back. Two accounts are PREMIUM anyway. This should be checked with the other app's owner before any payment report is trusted |
| ✅ possible now | Read-only transaction list (date, amount in ₹, status, order id, linked user), filters (status, date, amount), totals per status and month, CSV export |
| Not recommended | Editing payment rows by hand. Status must come from the payment gateway |
| 🔴 needs outside access | Reconciliation (fetch the real status of each order from Razorpay): Razorpay API keys, owner approval, and a decision on whether AuctionHub may write the result back (`UPDATE payments SET status, payment_id`) |
| API | `GET /api/admin/payments` · `/payments/:id` · `/payments/summary` |
| Pages | **new** Payments (list, filters, summary cards, CSV) · Payment details |

### 2.6 Banks and categories
| | |
|---|---|
| Data | ✅ both are **derived** from free text in `auctions` (155 banks; 8 category groups from `property_type`). List, filter and details exist |
| "Management" options | **A (no new table, risky):** rename/merge a bank = `UPDATE auctions SET bank_name = ? WHERE bank_name IN (…)` across many rows of a shared table. **B (recommended):** 🔴 new `auctionhub_banks` (canonical name, logo, website, active) and `auctionhub_bank_aliases` (raw spelling → bank), same for categories; `auctions` is never changed, the mapping is applied when reading |
| API | B: `GET/POST/PATCH /api/admin/banks`, `POST /api/admin/banks/:id/aliases`, same for `/categories` |
| Pages | Banks and Categories (exist; add edit/merge in B) |

### 2.7 Auction images and notices
| | |
|---|---|
| Data | ✅ view (exists on auction details: gallery and "Notice PDF n"). Files live on the media host (`MEDIA_BASE_URL`), not in this app |
| 🟡 with approval | Remove a link: `DELETE FROM auction_images WHERE auction_id = ? AND image_url = ? LIMIT 1` (the tables have no id column, so rows are matched on both values). Add a link to a file that already exists on the media host: `INSERT` |
| 🔴 needs storage access | **Uploading** new images or PDFs needs write access to wherever the media host stores files (not available to this app today), plus file-type and size checks and malware scanning. Deleting the file itself, likewise |
| API | `GET /api/admin/auctions/:id/media` · `POST /api/admin/auctions/:id/images` · `DELETE /api/admin/auctions/:id/images` {url} · same for `/notices` |
| Pages | Auction details → Media tab (manage), **new** Media overview (auctions without photos / without notices) |

### 2.8 Reports
| | |
|---|---|
| ✅ now | Auction reports (exist: status, bank, city, category, month, upcoming, completed). Plan status report (derived from `users`, counts only). Payment report (orders per status and month, totals) |
| 🟡 | Per-user reports need the directory decision |
| 🔴 | Subscription revenue and renewals need the subscription tables and confirmed payments |
| API | `GET /api/admin/reports?groupBy=…` (extend with `payments`, `plans`) |

### 2.9 Admin management (accounts in `auctionhub_admins`)
| | |
|---|---|
| Data | 🔴 table prepared (migration 002), **not created** |
| CRUD (SUPER_ADMIN only) | List admins · create (temporary password shown once to the creating SUPER_ADMIN, must be changed at first sign-in) · change role · disable / enable · reset password (new temporary password, ends sessions) · unlock. **No delete** (accounts are disabled, which keeps the audit trail intact). Guards: can't disable or demote yourself; the last active SUPER_ADMIN can't be disabled or demoted |
| API | `GET /api/admin/admins` · `POST /api/admin/admins` · `PATCH /api/admin/admins/:id` {role | status} · `POST /api/admin/admins/:id/reset-password` · `/unlock` |
| Pages | **new** Admins (list, create dialog, row actions) |

### 2.10 Profile and settings
| | |
|---|---|
| Exists | Profile (own account, change password, session, sign out everywhere), Settings (read-only switches) |
| Application settings | Today they live in `backend/.env` on purpose (secrets, approval switches). Recommended: keep it that way; switches are changed by the owner on the server, never from the browser. If editable business settings are wanted later (e.g. contact phone, banner text), 🔴 a small `auctionhub_settings` table with a whitelist of keys |

### 2.11 Blogs (table exists, not requested as a module but listed)
| | |
|---|---|
| Data | `blogs` exists and is empty. Ask whether the other app reads it (if it does, posts written here appear there) |
| CRUD | 🟡 `INSERT/UPDATE/DELETE blogs`; images need the same storage decision as §2.7 |
| API / Pages | `GET/POST/PATCH/DELETE /api/admin/blogs` · Blog list and editor |

---

## 3. Cross-cutting requirements for any write feature

1. **Restricted MySQL accounts, never `hado`**: one per area, limited to the exact tables and columns (§5.3).
2. **Audit log** 🔴 `auctionhub_admin_audit`: who (admin id), what (action, table, row key), when, before/after snapshot of changed columns (no passwords or tokens), request id. Written in the same transaction as the change. Read-only for everyone; never updated or deleted by the app.
3. **CSRF** on every non-GET (already used by admin sign-in), `Origin` check, SameSite=Strict cookie.
4. **Validation**: strict zod schemas, whitelisted columns, length limits, no unknown fields. URLs restricted to the media host.
5. **Optimistic locking** on `updated_at` for `auctions`; 409 on conflict.
6. **Confirmations**: destructive actions need a confirm dialog that states the effect; bulk actions are limited to 100 rows; delete needs the record title typed.
7. **Rate limits** per admin for writes (stricter than reads).
8. **Roles enforced on the server** (§4); the UI hides what a role can't do, the API refuses it anyway.
9. **Approval switches per area** (all default off), e.g. `ADMIN_WRITES_AUCTIONS_APPROVED`, `ADMIN_WRITES_USERS_APPROVED`, `ADMIN_WRITES_MEDIA_APPROVED`, `ADMIN_WRITES_ADMINS_APPROVED`. Each write endpoint answers 503 until its switch is on.
10. **Tests**: every write endpoint tested with mocks for role, CSRF, validation, conflict and audit; a static test that each repository touches only its allowed tables.

## 4. Role permissions (`auctionhub_admins.role`)

| Permission | VIEWER | ADMIN | SUPER_ADMIN |
|---|:-:|:-:|:-:|
| Dashboard, auctions, banks, categories, reports (read) | ✓ | ✓ | ✓ |
| Users and payments: counts | ✓ | ✓ | ✓ |
| Users and payments: personal details (if the directory is approved) | – | ✓ | ✓ |
| Create / edit / publish / unpublish auctions | – | ✓ | ✓ |
| Manage auction media links | – | ✓ | ✓ |
| Delete auctions (hard) | – | – | ✓ |
| Block / unblock / unlock users | – | ✓ | ✓ |
| Change a user's plan or expiry | – | – | ✓ |
| Manage banks and categories (option B) | – | ✓ | ✓ |
| Blogs | – | ✓ | ✓ |
| Manage admin accounts and roles | – | – | ✓ |
| Read the audit log | – | own actions | all |
| CSV exports with personal data | – | – | ✓ |

## 5. Every database write this would eventually require

Nothing below has been run. Each line needs your explicit approval (and the DBA for DDL and accounts). "Shared" means the other live application uses the same table.

### 5.1 Schema changes (DDL): new tables only, no existing table altered
| # | Change | For | Notes |
|---|---|---|---|
| D1 | `CREATE TABLE auctionhub_admins` (migration 002, prepared) | Admin sign-in, §2.9 | One table, no FK to existing tables |
| D2 | `CREATE TABLE auctionhub_admin_audit` | All writes (§3) | Append-only; FK to `auctionhub_admins` only |
| D3 | `CREATE TABLE auctionhub_banks`, `auctionhub_bank_aliases`, `auctionhub_categories`, `auctionhub_category_aliases` | §2.6 option B | Only if B is chosen |
| D4 | `CREATE TABLE auctionhub_plans`, `auctionhub_subscriptions` | §2.4 | Only after plan rules are confirmed |
| D5 | `CREATE TABLE auctionhub_admin_notifications` | Notifications page | Optional |
| D6 | `CREATE TABLE auctionhub_settings` | §2.10 | Optional |

None of these alters `auctions`, `users`, `payments`, the media tables, `blogs` or Flyway's table. All are prefixed `auctionhub_` so they can't clash with the other app's Flyway migrations, but its owner should still be told.

### 5.2 Data changes (DML)
| # | Statement shape | Table | Shared | Who | Module |
|---|---|---|:-:|---|---|
| W1 | `INSERT` first SUPER_ADMIN (provisioning script) | `auctionhub_admins` | no | owner, once | Sign-in |
| W2 | `UPDATE` failed count, lock, last login, session version, password (sign-in itself) | `auctionhub_admins` | no | app | Sign-in |
| W3 | `INSERT` / `UPDATE role, status, password_hash, must_change_password, session_version, locked_until` | `auctionhub_admins` | no | SUPER_ADMIN | §2.9 |
| W4 | `INSERT` audit rows | `auctionhub_admin_audit` | no | app | all |
| W5 | `INSERT INTO auctions (…)` | `auctions` | **yes** | ADMIN+ | §2.2 create |
| W6 | `UPDATE auctions SET <whitelisted columns>, updated_at WHERE id = ? AND updated_at = ?` | `auctions` | **yes** | ADMIN+ | §2.2 edit |
| W7 | `UPDATE auctions SET is_active = ?, updated_at WHERE id IN (…)` | `auctions` | **yes** | ADMIN+ | publish / unpublish |
| W8 | `DELETE FROM auction_images / auction_notices WHERE auction_id = ?`; `DELETE FROM user_saved_auctions WHERE auction_id = ?`; `DELETE FROM auctions WHERE id = ?` (one transaction) | 4 tables | **yes** | SUPER_ADMIN | hard delete |
| W9 | `INSERT` / `DELETE … WHERE auction_id = ? AND image_url = ? LIMIT 1` | `auction_images` | **yes** | ADMIN+ | §2.7 |
| W10 | same as W9 with `notice_url` | `auction_notices` | **yes** | ADMIN+ | §2.7 |
| W11 | `UPDATE users SET blocked = ?` | `users` | **yes** | ADMIN+ | §2.3 |
| W12 | `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, failed_attempt = 0, lock_time = NULL` | `users` | **yes** | ADMIN+ | §2.3 unlock |
| W13 | `UPDATE users SET account_type = ?, plan_expiry_date = ?` | `users` | **yes** | SUPER_ADMIN | §2.4 |
| W14 | `UPDATE payments SET status = ?, payment_id = ?` (from Razorpay only) | `payments` | **yes** | app (reconciliation) | §2.5, only if approved |
| W15 | `INSERT/UPDATE/DELETE` | `blogs` | **yes?** | ADMIN+ | §2.11 |
| W16 | `INSERT/UPDATE` | D3–D6 tables | no | ADMIN+/SUPER_ADMIN | as chosen |
| W17 | (option A only) `UPDATE auctions SET bank_name = ? WHERE bank_name IN (…)` | `auctions` | **yes** | SUPER_ADMIN | §2.6 A, not recommended |

**Never planned:** deleting or changing `users.role`, editing customers' names/emails/phones, deleting users, editing payment amounts, any `ALTER` of an existing table, any write as `hado`.

### 5.3 MySQL accounts and grants (each a separate approval)
| # | Account | Grants |
|---|---|---|
| G1 | `auctionhub_admin_app` (admin sign-in, prepared) | `SELECT, INSERT, UPDATE ON auctionhub_admins` |
| G2 | admin audit (can be G1) | `INSERT, SELECT ON auctionhub_admin_audit` |
| G3 | auction writer | `SELECT, INSERT, UPDATE ON auctions`; `SELECT, INSERT, DELETE ON auction_images, auction_notices`; `DELETE ON user_saved_auctions` and `DELETE ON auctions` only if hard delete is approved |
| G4 | user-status writer | `UPDATE (blocked, failed_login_attempts, locked_until, failed_attempt, lock_time) ON users`, plus `(account_type, plan_expiry_date)` only if W13 is approved; column-level, nothing else |
| G5 | payments reader | `SELECT ON payments` (and `UPDATE (status, payment_id)` only if W14 is approved) |
| G6 | blogs / D3–D6 | per table, as chosen |

## 6. Suggested order

| Phase | What | Database work |
|---|---|---|
| 0 (no approvals) | Build and test with mocks: payments list (read), subscriptions view (derived), media view, admin-management UI, write endpoints behind 503 switches, audit design | Read-only only |
| 1 | Admin sign-in live: D1, G1, W1, secrets, `ADMIN_AUTH_APPROVED`, `ADMIN_PANEL_APPROVED` | D1, G1, W1–W2 |
| 2 | Admin management + audit log | D2, G2, W3–W4 |
| 3 | Auction create/edit/publish/unpublish (+ media links) | G3, W5–W7, W9–W10 |
| 4 | Users: directory decision, block/unlock; payments read | G4, G5, W11–W12 |
| 5 | Plans/subscriptions, banks/categories (B), blogs, hard delete, reconciliation | D3–D6, W8, W13–W17 as approved |

## 7. Decisions needed from you

1. **Privacy:** reverse the 25 Dec decision so admins can see user and payment personal data (names, emails, phones)? If yes, for which roles (proposed: ADMIN and SUPER_ADMIN).
2. **Shared tables:** may AuctionHub write to `auctions`, `users`, the media tables and `blogs`, which the other application also uses? Please confirm with its owner, especially whether its imports overwrite edited auctions.
3. **Delete policy:** unpublish only, or also SUPER_ADMIN hard delete?
4. **Subscriptions:** plan names, prices, durations and rules (needed before D4). Also whether admins may grant or extend PREMIUM manually (W13).
5. **Payments:** all 29 orders show `created`. Should the other app's owner be asked how payments are confirmed, and is Razorpay reconciliation wanted (keys, W14)?
6. **Banks/categories:** option A (rewrite `auctions`) or B (new alias tables)? B is recommended.
7. **Media uploads:** where should new images and PDFs be stored, and who grants access?
8. **Blogs:** in scope? Does the other app display them?
