# AuctionHub production database activation: requirements and exact steps

**Prepared:** 25 Dec 2026. **Audience:** the owner, the DBA, and whoever deploys the backend.
**Status:** the code is complete and tested on real MySQL 8.0.46 with the production table structure. On the production database (`aquection_db`) nothing has been run, created or switched on:
- no SQL run;
- no account created;
- no permission changed;
- no migration run;
- `.env` unchanged;
- every approval switch is off.

Each step in §6 that changes anything is marked **APPROVAL**. It happens only when the owner approves that specific operation.

## 1. What will save and load, and where

All data lives in `aquection_db`, the database the other application already uses.
- **No separate users table.** Registration inserts into the existing `users` table.
- **Two new tables, both AuctionHub-only:**
  - `auctionhub_refresh_tokens` stores public sign-in sessions (migration 001);
  - `auctionhub_admins` stores admin panel accounts, kept separate from `users` by design (migration 002).
- **Nothing else** is created, and no existing column is altered.

| # | Feature | Table | SQL | API | MySQL account |
|---|---|---|---|---|---|
| 1 | New auction | `auctions` (existing) | INSERT | `POST /api/admin/auctions` | `auctionhub_writer` |
| 1 | Add image | `auction_images` (existing) | INSERT | `POST /api/admin/auctions/:id/images` | `auctionhub_writer` |
| 1 | Add notice | `auction_notices` (existing) | INSERT | `POST /api/admin/auctions/:id/notices` | `auctionhub_writer` |
| 1 | New blog post | `blogs` (existing) | INSERT | `POST /api/admin/blogs` | `auctionhub_writer` |
| 2 | Edit, Publish or Unpublish auction | `auctions` | UPDATE that row only (`WHERE id = ? AND updated_at = ?`) | `PATCH /api/admin/auctions/:id` | `auctionhub_writer` |
| 2 | Change image or notice link | `auction_images` / `auction_notices` | UPDATE (`… LIMIT 1`) | `PATCH /api/admin/auctions/:id/images` or `/notices` | `auctionhub_writer` |
| 2 | Edit blog post | `blogs` | UPDATE (with a version check) | `PATCH /api/admin/blogs/:id` | `auctionhub_writer` |
| 3 | Public registration | `users` (existing) | INSERT (`USER`, `FREE`, bcrypt cost 12) | `POST /api/auth/register` | `auctionhub_app` |
| 4 | Log in (existing and new users) | `users` (SELECT) + `auctionhub_refresh_tokens` (INSERT) | — | `POST /api/auth/login` | `auctionhub_app` |
| 4 | Stay signed in, log out | `auctionhub_refresh_tokens` | INSERT/UPDATE (rotation, revocation) | `POST /api/auth/refresh`, `/logout` | `auctionhub_app` |
| — | Admin sign-in | `auctionhub_admins` (new) | SELECT/UPDATE (lock-out, password change) | `/api/admin/auth/*` | `auctionhub_admin_app` |
| 6 | Public auction pages | `auctions`, `auction_images`, `auction_notices` | SELECT | `/api/auctions`, `/api/auctions/:id` | `auctionhub_ro` |
| — | Admin pages for plans, payments and saved auctions | `users`, `payments`, `user_saved_auctions` | SELECT (selected columns only) | `/api/admin/subscriptions`, `/payments`, `/saved` | `auctionhub_admin_ro` |

Delete is not possible anywhere:
- the API answers 405 for every role;
- no account has DELETE on an existing table.

The only DELETE grant is on AuctionHub's own `auctionhub_refresh_tokens`, for purging expired sessions.

**Existing users log in with their current passwords.** All 16 existing hashes are bcrypt `$2a$` (Spring's encoder; [auth-architecture.md](auth-architecture.md)). AuctionHub verifies and writes the same format, so accounts work in both applications.

### Columns written to existing tables

Exactly these columns, enforced by the grants and by a test that compares the code's SQL with the grant files.

| Table | INSERT | UPDATE |
|---|---|---|
| `auctions` | `property_id` (server-generated), `title`, `bank_name`, `city_name`, `property_type`, `reserve_price`, `auction_date`, `is_active`, `auction_end_date`, `emd_amount`, `bid_increment`, `emd_last_date`, `inspection_date`, `description`, `locality`, `location`, `area`, `facing`, `ownership`, `possession`, `bank_contact_details`, `contact_officer`, `contact_number`, `borrower_name`, `image_url`, `notice_url`, `created_at`, `created_by_email`, `updated_at` | The same, except `property_id`, `created_at` and `created_by_email`, which never change |
| `auction_images` | `auction_id`, `image_url` | `image_url` |
| `auction_notices` | `auction_id`, `notice_url` | `notice_url` |
| `blogs` | `title`, `content`, `is_featured`, `author`, `category`, `read_time`, `excerpt`, `image_url`, `created_at` | The same, except `created_at` |
| `users` | `email`, `password_hash`, `full_name`, `role`='USER', `account_type`='FREE', `blocked`=0, `copy_count`=0, `is_email_verified`=0, `is_verified`=0, `failed_attempt`=0, `created_at`, `updated_at` | **none** |

`payments`, `user_saved_auctions` and `flyway_schema_history` are never written.

## 2. Restricted MySQL accounts (the DBA creates them; none exist yet)

`hado` is never used for writes. Each app pool refuses `hado`, `root` and any account broader than its grant file. Before use, the app checks every account with `SHOW GRANTS` and stays switched off if the account can do more than listed.

| Account | Purpose | Grants file | Write rights |
|---|---|---|---|
| `auctionhub_ro` | Public auction reads; replaces `hado` | [dba-requirements.md §2.1](dba-requirements.md) | none |
| `auctionhub_admin_ro` | Admin pages for plans, payments and saved auctions | [sql/auctionhub_admin_ro.grants.sql](sql/auctionhub_admin_ro.grants.sql) | none; column-level SELECT; no customer contact details, email or password hash |
| `auctionhub_app` | Registration and log-in | [auth-activation-package.md §2](auth-activation-package.md) | INSERT on `users` (listed columns); `auctionhub_refresh_tokens` only |
| `auctionhub_admin_app` | Admin sign-in | [admin-auth.md §2](admin-auth.md) | SELECT, INSERT, UPDATE on `auctionhub_admins` only |
| `auctionhub_writer` | Admin Add and Edit | [sql/auctionhub_writer.grants.sql](sql/auctionhub_writer.grants.sql) | column-level INSERT/UPDATE on the 4 content tables; **no DELETE** |

The DBA also provides **one connection-security file** for all of them ([dba-requirements.md §2.3](dba-requirements.md)):
- the server's RSA public key, from `SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key'`, or
- the CA certificate.

New MySQL 8 accounts can't sign in without it, and the app never fetches the key over the connection.

Every account uses host `'localhost'`. That is correct only if production reaches MySQL through the SSH tunnel, or runs on the database host. Otherwise the DBA uses the backend server's address, never `'%'`.

## 3. Migrations (the DBA runs them; neither has been run)

| Migration | Creates | Needed for | Rollback |
|---|---|---|---|
| `migrations/001_auctionhub_auth.up.sql` | `auctionhub_refresh_tokens` (foreign key to `users.id`) | Log-in and sessions | `001_…down.sql` (DROP TABLE) |
| `migrations/002_auctionhub_admins.up.sql` | `auctionhub_admins` (no link to `users`) | Admin sign-in, and therefore admin Add/Edit | `002_…down.sql` |

`003_auctionhub_password_resets` is **not** part of this activation; password reset stays off.

Order: run each migration **before** creating the account granted on its table. MySQL refuses a grant on a table that doesn't exist.

## 4. Production configuration (`backend/.env` or the server's secret store)

| Setting | Production value | Today |
|---|---|---|
| `NODE_ENV` | `production` | development |
| `PORT` | the backend port behind the proxy | 5000 |
| `CORS_ORIGIN` | the exact public HTTPS origin, e.g. `https://www.<domain>`. This is also the CSRF allow-list. | `http://localhost:5173` |
| `APP_BASE_URL` | the public site URL | unset |
| `TRUST_PROXY` | `true` only behind a reverse proxy or load balancer | unset |
| `MEDIA_BASE_URL` | `https://www.madrasauction.com` | same |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | the production MySQL (tunnel) and `aquection_db` | a local tunnel (port not recorded here) |
| `DB_USER`, `DB_PASSWORD` | `auctionhub_ro`, its password | `hado` |
| `DB_ALLOW_PRIVILEGED_USER` | **remove**. It exists only so `hado` can read in development. | `true` |
| `DB_SERVER_PUBLIC_KEY` (or `DB_SSL_CA`) | path to the DBA's file (§2). Shared by every pool. | unset |
| `ADMIN_READ_DB_USER`, `ADMIN_READ_DB_PASSWORD` | `auctionhub_admin_ro`, its password | unset |
| `AUTH_DB_USER`, `AUTH_DB_PASSWORD` | `auctionhub_app`, its password | unset |
| `JWT_ACCESS_SECRET` | 48 random bytes (command below) | unset |
| `ADMIN_DB_USER`, `ADMIN_DB_PASSWORD` | `auctionhub_admin_app`, its password | unset |
| `ADMIN_JWT_SECRET` | 48 random bytes, **different** from `JWT_ACCESS_SECRET` | unset |
| `DB_WRITE_USER`, `DB_WRITE_PASSWORD` | `auctionhub_writer`, its password | unset |
| `ADMIN_MEDIA_HOSTS` | the hosts allowed in absolute image or notice links, e.g. `chennaibankauction.com` | unset |
| `ADMIN_DEV_PREVIEW` | **remove** | `true` |
| `AUTH_SHARED_ACCOUNTS_APPROVED` | `true`: **switch, last** for public sign-in | unset (off) |
| `ADMIN_AUTH_APPROVED` | `true`: switch for admin sign-in | unset (off) |
| `ADMIN_PANEL_APPROVED` | `true`: switch for the admin panel | unset (off) |
| `ADMIN_WRITES_APPROVED` | `true`: switch for admin Add and Edit, **last of all** | unset (off) |
| `PRICING_APPROVED` | stays `false` until the owner approves selling at the published prices. Plans from migrations 005 and 006 are listed either way | unset (off) |

Leave these unset: `ADMIN_USER_DIRECTORY_APPROVED`, `DETAILS_LOGIN_GATE`, `SHOW_BANK_CONTACT_DETAILS`, and the email settings. They are separate decisions.

**Secrets.** Generate each one on the server with:

```
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

- Never commit them or paste them into chat.
- Keep them stable: changing a JWT secret signs everyone out.

**Frontend.** Build with `npm run build`, and serve `frontend/dist` from the same origin as `/api`. Alternatively, set `VITE_API_BASE_URL` at build time. Never serve the Vite dev server in production.

**Hosting.** Requirements:
- HTTPS: the session cookies are `Secure` and `SameSite=Strict`;
- one backend process, or a shared rate-limit store if there are several;
- server logs kept, because `[admin-audit]` lines are the audit record unless an audit table is approved.

## 5. After a page refresh or server restart

- **Saved records:** every save is a committed InnoDB transaction in `aquection_db`. Nothing is kept only in the app's memory, so the data survives page refreshes, backend restarts and redeploys. The end-to-end test reloads every record from MySQL after saving.
- **Public sign-in:**
  - The session lives in `auctionhub_refresh_tokens`. After a restart, the next page load refreshes it.
  - Access tokens (10 minutes) stay valid as long as `JWT_ACCESS_SECRET` is unchanged.
- **Admin sign-in:** the cookie is checked against `auctionhub_admins` on every request (`session_version`). It survives a restart if `ADMIN_JWT_SECRET` is unchanged. Sessions end after 30 minutes idle, or 8 hours at most.
- **Public site updates:**
  - Auction lists and detail pages read MySQL directly on each request, so publish, unpublish and edits show on the next page load.
  - Filter counts and statistics are cached for 5–10 minutes. An admin save clears that cache in the same process. With several backend processes, the other processes' counts can lag by up to 10 minutes.
- **Lost on restart (by design):** in-memory rate-limit counters and caches. Both rebuild automatically.

## 6. Exact activation steps

Do each phase in a quiet window. Phases 2–6 can each be undone on their own (the undo column).

| Step | Who | Action | Check | Undo |
|---|---|---|---|---|
| **0. Approvals** |
| 0.1 | Other application's owner | **Written confirmation:** (a) new users with `is_verified=0`, `is_email_verified=0`; shared accounts across both apps; (b) the auction ID format `<first 4 bank letters (1–3 letters padded with X, e.g. SBIX) or PROP><11 digits>`, the rule in AuctionBank's AuctionController; (c) whether their caching or re-imports can delay or overwrite AuctionHub edits; (d) permission for AuctionHub to insert and update `auctions`, `auction_images`, `auction_notices` and `blogs`. Blog posts go live on save. | in writing | — |
| 0.2 | Owner | Approve this document and the hosting details (§4) | — | — |
| **1. Backup** (APPROVAL: DBA access) |
| 1.1 | DBA | `mysqldump --single-transaction --routines --triggers --set-gtid-purged=OFF aquection_db \| gzip > aquection_db_<date>.sql.gz`, stored encrypted off the server | the file restores into a scratch schema with the same row counts | — |
| 1.2 | DBA | Baseline queries: [auth-activation-package.md §7](auth-activation-package.md) A and B, plus [production-readiness-report.md §5](production-readiness-report.md) step 3 | values recorded | — |
| **2. Read accounts: removes `hado` from the app** (APPROVAL: create 2 accounts) |
| 2.1 | DBA | Provide the key file (§2) | — | — |
| 2.2 | DBA | Create `auctionhub_ro` (dba-requirements §2.1) and `auctionhub_admin_ro` (its grants file) | `SHOW GRANTS FOR …` matches the files exactly | `DROP USER` |
| 2.3 | Owner (APPROVAL: `.env`) | Set `DB_USER`/`DB_PASSWORD` = `auctionhub_ro`, `DB_SERVER_PUBLIC_KEY`, `ADMIN_READ_DB_USER`/`PASSWORD`; remove `DB_ALLOW_PRIVILEGED_USER`; restart | `/api/health` OK; public auction pages load | restore the previous 4 lines; restart |
| **3. Hosting** (APPROVAL: deploy) |
| 3.1 | Owner | HTTPS site; `NODE_ENV=production`, `CORS_ORIGIN`, `APP_BASE_URL`, `TRUST_PROXY`; remove `ADMIN_DEV_PREVIEW`; serve `frontend/dist` | the site loads over HTTPS; `/api/auth/status` shows everything unavailable | redeploy the previous build |
| **4. Public registration and log-in** (APPROVAL: migration 001, account, switch) |
| 4.1 | DBA | Run migration 001 | `auctionhub_refresh_tokens` exists | 001 down |
| 4.2 | DBA | Create `auctionhub_app` with exactly its grants | `SHOW GRANTS` matches | `DROP USER` |
| 4.3 | Owner | Set `AUTH_DB_USER`/`PASSWORD` and `JWT_ACCESS_SECRET`; restart | `/api/auth/status`: everything ready except approval | remove the lines |
| 4.4 | Owner | `AUTH_SHARED_ACCOUNTS_APPROVED=true`; restart | registration and sign-in `available: true`; passwordReset and accountChanges `false` | set it to `false`; restart |
| 4.5 | Owner (APPROVAL: one real user row) | Live test, [auth-activation-package.md §6](auth-activation-package.md): register one test account; duplicate → 409; wrong password → 401; log in; refresh the page; restart the backend, then confirm still signed in; log out; one existing user logs in with consent | all as expected | the DBA removes the test row only if approved |
| **5. Admin sign-in, panel read-only** (APPROVAL: migration 002, account, first SUPER_ADMIN, switches) |
| 5.1 | DBA | Run migration 002 | `auctionhub_admins` exists | 002 down |
| 5.2 | DBA | Create `auctionhub_admin_app` (admin-auth.md §2) | `SHOW GRANTS` matches | `DROP USER` |
| 5.3 | Owner | Set `ADMIN_DB_USER`/`PASSWORD` and `ADMIN_JWT_SECRET` | — | remove |
| 5.4 | Owner (APPROVAL: one admin row) | Provision the first SUPER_ADMIN: `node --env-file=.env scripts/provision-admin.js --email <owner's email> --name "<name>" --role SUPER_ADMIN`, (dry run: checks every prerequisite), then the same with `--activate --execute` in an interactive terminal. It shows a one-time password once, never logged; that password must be changed at first sign-in. | one row in `auctionhub_admins` | set its status to DISABLED |
| 5.5 | Owner | `ADMIN_AUTH_APPROVED=true`, then `ADMIN_PANEL_APPROVED=true`; restart; sign in; change the password | the panel opens; Save is disabled with "switched off (ADMIN_WRITES_APPROVED)" | switches to `false` |
| **6. Admin Add and Edit** (APPROVAL: writer account, switch, live test) |
| 6.1 | DBA | Create `auctionhub_writer` from its grants file. Optionally `ALTER USER … WITH MAX_USER_CONNECTIONS 10`. | `SHOW GRANTS` matches; no DELETE; no `users`/`payments` | `DROP USER` |
| 6.2 | Owner | Set `DB_WRITE_USER`/`PASSWORD` and `ADMIN_MEDIA_HOSTS`; restart | `/api/admin/session`: `writeRole: true`, `writerReady: false` (switch still off) | remove |
| 6.3 | Owner | `ADMIN_WRITES_APPROVED=true`; restart | session `writes: true`, `writerReady: true`. If `writerReady` is false, stop: the grants don't match. | set it to `false`; restart (writes stop at once) |
| 6.4 | Owner (APPROVAL: real rows) | Live test: create one auction **unlisted** titled "TEST …"; edit one field; add one image and one notice; refresh the page and restart the backend, then confirm everything is still there; publish it, confirm it appears on the public site; unpublish it, confirm it's gone; create one blog post only if approved | rows in MySQL match; `created_by_email` = the admin; `[admin-audit]` lines in the log | Delete is off. The test rows stay, or the DBA removes them by hand if approved. |
| **7. Close** |
| 7.1 | DBA | Re-run the baseline from step 1.2 | existing rows unchanged, apart from the other application's own activity | — |

**Emergency stop:** set the relevant switch to `false` and restart. The second line of defence is `REVOKE` or `DROP USER` for that account. The backup from step 1 is the last resort, and the owners of both applications decide that together, because it would also undo the other application's changes.

## 7. Verified before this document (real MySQL, not mocks)

Run on a local MySQL 8.0.46 with the exact production table structure. Every account was created from the exact grant files above.

| Suite | Result |
|---|---|
| `tests/admin.persistence.e2e.test.js`: the real routers and real pools; every save reloaded from MySQL and through the admin and public APIs | 12/12 |
| `tests/admin.writes.db.test.js`: rollback, version conflicts, database-level refusal of DELETE, DDL and protected columns | 12/12 |
| The auth session's `tests/integration.localdb.test.js`: registration, log-in, refresh and logout; admin sign-in and admin writes | 17/17 |
| Full backend / frontend | 346/346 · 10/10 + 127/127 |

## 8. Remaining blockers

No code work remains for the six requirements. These are what remain:

| # | Blocker | Owner |
|---|---|---|
| B1 | Written confirmations 0.1 (a)–(d) from the other application's owner | Other application's owner |
| B2 | Approval of each step marked APPROVAL in §6 | Owner |
| B3 | The five accounts, the key file and migrations 001 and 002 | DBA, after B2 |
| B4 | Hosting facts: public HTTPS origin, proxy or not, how the backend is deployed and restarted, and whether production reaches MySQL through the tunnel (decides the account host) | Owner |
| B5 | Secrets: 5 account passwords, `JWT_ACCESS_SECRET`, `ADMIN_JWT_SECRET` | Owner and DBA, outside chat |
| B6 | Decisions: what happens to test rows; audit table or logs ([admin-audit-design.md](admin-audit-design.md)); allowed media hosts | Owner |
| B7 | **Not covered by these six requirements:** the AuctionHub public site has no blog page. Blog posts save to `blogs` and show in the admin panel and in the other application, but not on AuctionHub's public pages. Building one is a separate decision. | Owner |
