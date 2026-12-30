# AuctionHub admin panel: API, security and what's still needed

**Audience:** the site owner, the DBA, and developers extending the admin panel.
**Status (25 Dec 2026):** **implemented and tested; access disabled pending approvals.** Read-only. It answers `503` until the approvals in §5 are given. Since 25 Dec 2026 it uses its **own sign-in** against `auctionhub_admins` (`admin-auth.md`), which stays off until migration 002 and its prerequisites are approved. It is exercised only with mocked authentication and data, plus a read-only check of the auction queries. No database change was made to build it.

> **Owner decisions, 25 Dec 2026**
> - `ADMIN_PANEL_APPROVED` stays **false**. The 7 existing `ADMIN` accounts from the other application do **not** get AuctionHub admin access.
> - `ADMIN_USER_DIRECTORY_APPROVED` stays **false**. No other user's name, email or phone number is shown. **Aggregate, non-personal account counts are acceptable**, so the dashboard's user counts no longer depend on this switch (they still need sign-in, because they are read through the restricted account).
> - Registration and login stay disabled; `AUTH_SHARED_ACCOUNTS_APPROVED` stays false.
> - Standing database rule: no schema changes, record changes, new database users, permission changes, migration 001, admin-account insertion or role modification.

---

## 1. What it is

A separate staff area at `/admin` (frontend `src/admin/`, backend `src/admin/`). It shares nothing with the public site's sign-in: administrators are rows in `auctionhub_admins` (not the shared `users` table) and sign in with email and password (`admin-auth.md`; no second factor, owner decision 25 Dec 2026). It has its own layout, routes, guard and API.

| Page | Route | API | Data source |
|---|---|---|---|
| Login | `/admin/login`, `/admin/change-password` (forced first step for temporary passwords) | `POST /api/admin/auth/login`, `/change-password`; `GET /api/admin/auth/session` | `auctionhub_admins` |
| Dashboard | `/admin/dashboard` | `GET /api/admin/dashboard?from&to` | auctions (+ user counts if approved) |
| Auctions | `/admin/auctions`, `/admin/auctions/:id` | `GET /api/admin/auctions`, `/auctions/:id` | auctions, auction_images, auction_notices |
| Users | `/admin/users`, `/admin/users/:id` | `GET /api/admin/users`, `/users/:id` | users (safe columns), user_saved_auctions, auctionhub_refresh_tokens |
| Banks | `/admin/banks` | `GET /api/admin/banks` | derived from `auctions.bank_name` |
| Categories | `/admin/categories` | `GET /api/admin/categories` | derived from `auctions.property_type` |
| Reports | `/admin/reports` | `GET /api/admin/reports?groupBy&from&to`, `/auctions` | auctions |
| Notifications | `/admin/notifications` | `GET /api/admin/notifications` → **503** | none exists (§6) |
| Profile | `/admin/profile` | `GET /api/admin/auth/session`, `POST /api/admin/auth/change-password`, `/logout` | own `auctionhub_admins` row |
| Settings | `/admin/settings` | `GET /api/admin/settings` | server switches (booleans only) |

There are no banks, categories or notifications tables. Banks and categories are computed from `auctions`; the same rules as the public site apply (city spellings merged, 8 category groups, reserve prices above ₹1,000 Cr excluded from totals).

## 2. Security

Order of checks on every `/api/admin/*` request (`src/admin/admin.routes.js`):

1. Per-IP rate limit (300 / 15 min) → `429 RATE_LIMITED`
2. `requireAdminSession` (`src/middleware/requireAdminSession.js`, owned by the admin-auth work): the HttpOnly `ah_admin` cookie (Path=/api/admin), the admin **reloaded from `auctionhub_admins`** on every request (status, lock-out, `session_version`, forced password change). Public-site tokens, Bearer headers and the `users` table play no part → `401 ADMIN_SESSION_REQUIRED/EXPIRED`, `403 ADMIN_DISABLED` / `ADMIN_PASSWORD_CHANGE_REQUIRED`, `423 ADMIN_LOCKED`, `503 ADMIN_AUTH_UNAVAILABLE`
3. Role from that row: `VIEWER`, `ADMIN` and `SUPER_ADMIN` all get `admin:read` while the panel is read-only; anything else → `403 ADMIN_REQUIRED`. Never from a token claim, header, query or body
4. Read-only: any method other than GET/HEAD → `405 METHOD_NOT_ALLOWED`
5. Owner approval `ADMIN_PANEL_APPROVED` → `503 ADMIN_UNAVAILABLE`
6. Per-admin rate limit (600 / 15 min; user directory 120 / 15 min) → `429`
7. Access log line `[admin] admin=<id> <METHOD> <path> → <status>`: no query string, body, email or name

Also: `Cache-Control: private, no-store`; zod strict schemas (unknown parameters → 400; sort columns are whitelisted, never SQL text); parameterised SQL only; auction reads through the READ ONLY pool and privilege guard; user rows mapped through a whitelist (`toAdminUser`), so a password hash, token or lockout field can't reach the browser even if selected by mistake.

Sign-in itself (email + password, lock-out after repeated failures, CSRF on POSTs, idle 30 min / max 8 h sessions, sign-out ending every session) is described in `admin-auth.md`. A disabled, locked or password-changed admin loses access on the next request.

**Frontend** (`AdminRoute`): always asks the server (`GET /api/admin/session`); no token is held in JavaScript and nothing in `localStorage` is trusted. `401` → `/admin/login?next=…` (with "session ended", "disabled" or "locked" as applicable); `ADMIN_PASSWORD_CHANGE_REQUIRED` → `/admin/change-password`; other `403` → Access denied; `ADMIN_UNAVAILABLE` → "not enabled yet". Any later panel request that reports the session ended triggers the same redirect. Being signed in on the public site, even as a `users`-table ADMIN, does not open the panel. There is **no admin registration and no default admin account**.

## 3. Endpoints

All `GET`. Success: `{ success: true, data, meta? }`. Errors: `{ success: false, code, message, details? }`.

| Path | Query | Returns |
|---|---|---|
| `/session` | — | `{ admin: { id, email, fullName, role }, permissions: ['admin:read', 'users:read'?], features }` |
| `/dashboard` | `from`, `to` (YYYY-MM-DD, auction date) | totals (all rows), status distribution, top 8 banks and cities, monthly trend (default: 12 months back + 2 ahead), 8 recent changes, non-personal user counts (total, admins, premium, blocked, new in 30 days, registrations per month) or `{ available: false }`. Never names, emails or phones |
| `/auctions` | `page`, `limit` ≤100, `q` ≥2 chars, `status` all/upcoming/live/past/tbc, `listed` all/active/inactive, `bank`, `city`, `category`, `from`, `to`, `sort` id/title/bank/city/reservePrice/auctionDate/updatedAt, `order` | rows + `meta { page, limit, total, totalPages }` |
| `/auctions/:id` | — | full record incl. unlisted rows and bank contact text (staff view). `borrower_name` and `created_by_email` are never selected |
| `/banks` | `page`, `limit`, `q`, `sort` name/total/upcoming/reserve, `order` | per bank: total, upcoming, live, completed, tbc, reserve total, next auction; `meta.withoutBank` |
| `/categories` | — | 8 groups with counts and their most common recorded property types |
| `/reports` | `groupBy` status/bank/city/category/month, `from`, `to` | rows, `unassigned`, `totals` |
| `/users/stats` | — | non-personal counts (total, admins, premium, blocked, new in 30 days, sign-ups per month). Not gated by the directory switch |
| `/users` | `page`, `limit`, `q` (name/email), `role`, `accountType`, `status` active/blocked/locked, `sort` createdAt/name/email, `order` | safe user fields |
| `/users/:id` | — | safe fields + phone, saved-auction count, active AuctionHub sign-ins |
| `/settings` | — | feature switches as booleans and durations |
| `/notifications` | — | `503 ADMIN_NOTIFICATIONS_UNAVAILABLE` |
| `/platform` | — | dashboard counts for payments, plans, saved auctions, media and blogs; each part `{ available, … }` so one missing grant hides only that card |
| `/subscriptions` | — | plan status counts from `users.account_type` + `plan_expiry_date` (no plan tables exist): per type (PREMIUM / FREE / NOT_SET), expiry ahead / passed / within 30 days, expiry dates per month. Counts only |
| `/payments/summary` | — | totals, per status, per month, distinct order amounts. Amounts converted from paise to rupees. "Order value", never revenue: all 29 rows are `created` with no gateway payment id (25 Dec 2026) |
| `/payments` | `page`, `limit`, `status`, `from`, `to` (created date), `sort` createdAt/amount, `order` | id, order value, currency, status, description, created, `orderRef` (last 4 characters only), `gatewayPaymentRecorded`, `linkedAccount` (yes/no). Never customer name, email, phone or user id |
| `/media/summary` | — | own photos vs generic placeholders, gallery and notice coverage, notice file types |
| `/media` | `page`, `limit`, `q`, `has` all/gallery/notices/noPhoto/noNotice/none, `listed` | auctions with photo/gallery/notice counts and a thumbnail |
| `/saved` | — | saved-auction totals and the 10 most-saved auctions. Never who saved them |
| `/blogs` | `page`, `limit` | posts (title, author, category, date, featured); the table is empty today |

All of the above read through the app's READ ONLY pool. `tests/admin.insights.test.js` checks that every statement is a single SELECT and never names a personal or secret column.

Two more reads feed the Edit forms, through the same READ ONLY pool:

| Endpoint | Returns |
|---|---|
| `GET /auctions/:id/record` | stored values as they are, the `updated_at` version, and image/notice link rows. Never `created_by_email`. |
| `GET /blogs/:id` | the stored post, plus a version: a hash of its values, because `blogs` has no `updated_at` |

### 3.0 Add and Edit (built 25 Dec 2026, switched OFF)

Plan and table-wise report: [admin-add-edit-plan.md](admin-add-edit-plan.md).

| Method and path | Table | Body |
|---|---|---|
| `POST /auctions` | `auctions` | `title, bankName, city, propertyType, reservePrice, auctionDate` required; `listed` defaults to false; other columns optional |
| `PATCH /auctions/:id` | `auctions` (+ the matching media row) | `{ version, changes }`. Publish and unpublish are `changes: { listed }`. |
| `POST /auctions/:id/images` · `/notices` | `auction_images` · `auction_notices` | `{ url }` |
| `PATCH /auctions/:id/images` · `/notices` | same (+ `auctions.image_url`/`notice_url` when they matched) | `{ from, to }` |
| `POST /blogs` | `blogs` | `title, content` required; `isFeatured, author, category, excerpt, imageUrl` optional |
| `PATCH /blogs/:id` | `blogs` | `{ version, changes }` |

A write passes these checks, in this order:

| Check | Refusal |
|---|---|
| Admin session | 401 |
| Role ADMIN or SUPER_ADMIN | 403 `ADMIN_WRITE_FORBIDDEN` |
| CSRF token and Origin | 403 |
| `ADMIN_WRITES_APPROVED` (auctions, media, blogs) or `ADMIN_PRICING_WRITES_APPROVED` (pricing plans, SUPER_ADMIN only); neither opens the other | 503 `ADMIN_WRITES_DISABLED` / `PRICING_WRITES_DISABLED` |
| Writer account passes `SHOW GRANTS` (`src/admin/writerDb.js`: never `hado`, no DELETE or DDL, only the 4 tables, TLS or pinned key) | 503 `ADMIN_WRITER_UNAVAILABLE` |
| Write rate limit | 429 |
| Strict schema: unknown or read-only fields are refused | 400 |
| Transaction, optimistic version check | 409 `ADMIN_EDIT_CONFLICT` |

After a successful write:
- the server clears the in-process caches, so the public site and dashboard show the change on their next load;
- it logs one audit line with field names only ([admin-audit-design.md](admin-audit-design.md)).

**There is no delete:**
- `DELETE` and `PUT` get 405 everywhere;
- the writer account has no DELETE grant;
- the UI's Delete buttons are disabled.

The development preview never writes; every non-GET request there gets 405.

### 3.1 Development preview (development builds only)

`/api/admin/dev/*` serves the same read routes **without admin sign-in**, so the panel can be built against the real database before admin accounts exist (`src/admin/devPreview.js`). It is not a way around sign-in:

- The `/dev` router is mounted only when `ADMIN_DEV_PREVIEW=true` **and** `NODE_ENV` is exactly `development` **and** `TRUST_PROXY` is off. Otherwise `/api/admin/dev/*` is an ordinary admin path and answers 401 from the normal sign-in check (verified live with `NODE_ENV=production`: 401, and the server logs "ADMIN_DEV_PREVIEW ignored").
- Each request must come over a loopback socket with a `localhost` Host header, no `Forwarded`/`X-Forwarded-*`/`X-Real-IP`/`Via` header, and a localhost `Origin` if any; otherwise 403 `ADMIN_DEV_PREVIEW_REFUSED`. GET/HEAD only (405 otherwise).
- The session is a synthetic read-only viewer (`id: null`), never an `auctionhub_admins` row. The user directory stays off (503). Requests are logged as `[admin] dev-preview GET /api/admin/dev/… → status`.
- `/api/admin/auth`, `requireAdminSession` and every other `/api/admin/*` route are unchanged: still 401 without an admin session.
- Frontend: `probeDevPreview()` runs only under `import.meta.env.DEV`, so a production build never requests `/api/admin/dev`. The built `dist/` contains no trace of it (checked: 0 matches for `admin/dev`, `devPreview`, `Development preview`). The panel shows an amber "Development preview" banner and has no sign-out in this mode.
- Add, Edit and Publish forms load real records, but Save is disabled: the preview has no admin identity. Delete, plan, payment and admin-account actions are disabled.

## 4. Verification

- **Add and Edit:**
  - `tests/admin.writes.routes.test.js`: check order, roles, CSRF, switch, writer, read-only fields, validation, no delete, the preview never writes.
  - `tests/admin.writes.safety.test.js`: grant checker; every SQL statement captured and checked against `docs/sql/auctionhub_writer.grants.sql`.
  - `tests/admin.writes.db.test.js`: persistence on the **separate local test database** (`npm run testdb:up`: MySQL 8.0.46 on 127.0.0.1:33306, production table structure, synthetic rows, writer created from the DBA grant file). Covers add, edit, conflict, race, rules, publish, media sync, blogs and rollback, and that MySQL itself refuses DELETE, read-only columns, DDL, `users` and `payments`. Skipped when that database isn't running.
  - Frontend: `tests/components/admin.writes.test.jsx`.

- `tests/admin.devPreview.test.js` (when the preview may exist, loopback/Host/proxy/Origin refusal, read-only, directory off, production routes unchanged) and `tests/admin.insights.test.js` (SELECT-only, no personal columns, masking, paise→rupees). Frontend: `tests/components/admin.preview.test.jsx` and `admin.devProbe.test.jsx` (no request in a production build).
- `npm test` (backend): `tests/admin.security.test.js` (authentication, authorization, role manipulation, expiry and revocation, approval gates, read-only enforcement, data safety, validation, rate limits) and `tests/admin.data.test.js` (SQL builders and service). In-memory only; no database connection.
- `node --env-file-if-exists=.env scripts/verify-admin-live.js`: read-only check of the admin auction queries against the live database, cross-checked with independent SQL; confirms no auction row changed. Reads no `users` data. 22/22 passed on 25 Dec 2026.
- `tests/admin.security.test.js` signs in through the real admin-auth service (in-memory `auctionhub_admins`, real JWT and bcrypt) and proves public-site tokens, forged cookies, expired, signed-out, disabled, locked and temporary-password sessions are refused, and that a forced password change ends the old session.
- Frontend: `tests/components/admin.test.jsx` (route protection, admin login with email and password only, forced password change, layout, dashboard, modules, CSV) and `tests/components/admin.flow.test.jsx` (full journeys with a mocked admin session: login → dashboard → auctions → details → back → banks → bank details → categories → reports → notifications → profile → settings → sign out; active sidebar, breadcrumbs and back navigation checked at every step). Shared fixtures: `tests/components/admin.fixtures.jsx`.

## 5. Approvals needed (nothing below has been done)

| # | Item | Who | Effect |
|---|---|---|---|
| 1 | The admin sign-in prerequisites in `admin-auth.md` (`ADMIN_AUTH_APPROVED`, a restricted `ADMIN_DB_USER`, migration 002, `ADMIN_JWT_SECRET`). The public site's `dba-requirements.md` items are needed only for the `users` counts | DBA + owner | Without them, no one can open the admin panel |
| 2 | ~~Decision A7 revised~~ **Declined 25 Dec 2026.** The existing `ADMIN` rows belong to the other application and get no access. The approved designation is now `auctionhub_admins` (§5.1); enabling also needs `ADMIN_PANEL_APPROVED=true` | Owner | Panel stays off |
| 3 | User directory: **declined 25 Dec 2026**. Names, emails and mobile numbers stay hidden; aggregate counts are allowed | Owner (privacy decision) | `/admin/users*` stays `503` |
| 4 | DB grants for item 3 | DBA | **None beyond `dba-requirements.md` §2.2**: the panel reads only columns that grant already lists (`users` safe columns, `user_saved_auctions`, `auctionhub_refresh_tokens`) |
| 5 | **Migration 002 `auctionhub_admins`** (prepared 25 Dec 2026, **not executed**): `migrations/002_auctionhub_admins.up.sql` / `.down.sql` | Owner + DBA | Until it runs, admin sign-in stays `503 ADMIN_AUTH_UNAVAILABLE` |
| 6 | `GRANT SELECT, INSERT, UPDATE ON aquection_db.auctionhub_admins` to the restricted admin account `ADMIN_DB_USER` (written as a comment in 002, not part of it) | Owner + DBA | Needed after item 5 |
| 7 | Provisioning the first `SUPER_ADMIN` row (one explicit, approved step; no default account or password) | Owner | Needed after items 5 and 6 |

### 5.1 Dedicated admin accounts: owner decision, 25 Dec 2026

The owner decided that **Admin Panel accounts live in one new table, `auctionhub_admins`, inside the existing `aquection_db`**. No separate database is used. Existing tables stay unchanged, and the shared `users` table is **not** used for Admin Panel sign-in. Admin authentication, account provisioning and route authorization must all use `auctionhub_admins`.

**Prepared, not executed:** migration 002 creates the table and inserts no rows. It has no foreign key to `users` and contains no ALTER, DML or GRANT, which `tests/migration002.static.test.js` checks. The rollback drops only that table. A read-only check found MySQL 8.0.46, utf8mb4_0900_ai_ci, and no table by that name.

| Column | Purpose |
|---|---|
| `email` (unique, lower-case), `full_name` | Identity; a case- and accent-insensitive unique key |
| `password_hash` | bcrypt only (a CHECK enforces the `$2?$1?$` shape and 60 characters) |
| `role` `VIEWER` / `ADMIN` / `SUPER_ADMIN`, default `VIEWER` | Panel role, separate from `users.role` |
| `status` `ACTIVE` / `DISABLED`, default `DISABLED`; `disabled_at`, `disabled_reason` | New accounts start disabled |
| `must_change_password` (default 1) | Forced change on first sign-in |
| `failed_login_count`, `locked_until` | Per-account lock-out |
| `session_version` | Revocation without a sessions table: tokens carry it, and an increment ends every session |
| `password_changed_at`, `last_login_at`, `created_by` (self-FK), `created_at`, `updated_at` | Audit fields; no IP or device stored |

**Code (built 25 Dec 2026, mocks only; switched off until items 1, 5–7 are approved):**
- Sign-in API `/api/admin/auth` (`src/adminAuth/**`, contract in `admin-auth.md` §3): `GET /status`, `/csrf`, `/session`; `POST /login` (email, password), `/logout` (ends every session of that admin), `/change-password`. Own JWT audience and secret; the session is the HttpOnly `ah_admin` cookie (Path=/api/admin); CSRF on every POST.
- `/api/admin/*` is guarded by `requireAdminSession`, which reloads the row from `auctionhub_admins` on every request. The old `requireAuth` + `requireRole('ADMIN')` path (`users.role`) is **removed** from the panel.
- Provisioning: `scripts/provision-admin.js` (CLI only; no HTTP endpoint, no public registration; runs only with the owner's approval).
- Frontend: `AdminLogin` (email, password), `/admin/change-password` (forced step), `AdminRoute` and Profile use `adminAuthService` in `src/admin/services/adminService.js`.

**Admin accounts:** none is created by this code, and there is no default administrator or password. Existing `users` rows with `role='ADMIN'` get no Admin Panel access (owner decision, 25 Dec 2026).

## 6. Not built (missing APIs and what each would need)

| Feature | Needs |
|---|---|
| Add / edit / delete auctions | Business approval; an `UPDATE`/`INSERT` grant on `auctions` (shared with the other app); audit trail; CSRF on the new routes |
| Bank and category management | New tables (`auctionhub_banks`, `auctionhub_categories`) or approval to normalise `auctions`; today both are free text |
| Block users, change roles, delete users | Explicit approval; `UPDATE (blocked, role)` grants, which §2.2 deliberately excludes; audit trail. The accounts are shared with another app |
| Notifications | A table, e.g. `auctionhub_admin_notifications (id, category ENUM('auction','user','system','security'), title, body, created_at, read_at, recipient_user_id NULL)`, a producer (what creates notifications), and `GET /api/admin/notifications?unread&page` → `{ id, category, title, body, createdAt, read }` + `POST /:id/read` (CSRF). The page and list component already accept this shape |
| Persistent admin audit log | A table, e.g. `auctionhub_admin_audit (id, admin_user_id, method, path, status, created_at)`. Today it is a log line only |
| Admin settings changes | Settings live in `backend/.env` on purpose; editing them from the browser is not planned |
