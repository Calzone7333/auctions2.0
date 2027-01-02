# AuctionHub production readiness: consolidated report

**Prepared:** 25 Dec 2026 by the two development sessions together: the admin panel session and the authentication session.
**Audience:** the owner, the DBA, and whoever deploys the site.
**Exact production steps:** [production-database-activation.md](production-database-activation.md).
**Status:** nothing has been activated. No SQL has been run, no MySQL account created, no setting changed, nothing deployed. Every switch is off.

This report summarises and orders the existing packages. The detail lives in these documents:

| Area | Document |
|---|---|
| Public registration and login | [auth-activation-package.md](auth-activation-package.md), [dba-requirements.md](dba-requirements.md) |
| Admin sign-in | [admin-auth.md](admin-auth.md) |
| Admin Add/Edit | [admin-activation-checklist.md](admin-activation-checklist.md), [sql/auctionhub_writer.grants.sql](sql/auctionhub_writer.grants.sql) |
| Admin insight pages, read account | [sql/auctionhub_admin_ro.grants.sql](sql/auctionhub_admin_ro.grants.sql) (new draft) |

---

## 1. Completed and verified

| Feature | State | Turned on by |
|---|---|---|
| Public auction site (listings, details, blogs) reading the real database | **Live in development** (read-only, via `hado` forced to READ ONLY) | already on |
| Public registration (new `USER`/`FREE` in `users`, bcrypt cost 12) | Code complete, tested, **off** | `AUTH_SHARED_ACCOUNTS_APPROVED` |
| Public login with current passwords, JWT access token, refresh rotation with reuse detection, CSRF, rate limits, protected routes | Code complete, tested, **off**. Forms stay disabled until the server reports sign-in available. | same switch |
| Profile edit, password change, password reset, saving properties | **Disabled in code** (503 `ACCOUNT_CHANGES_UNAVAILABLE`), not by a setting | needs a code change and approval |
| Admin sign-in (separate `auctionhub_admins` table, no public sign-up, provisioning script, lock-out, forced password change) | Code complete, tested, **off** | `ADMIN_AUTH_APPROVED` |
| Admin panel: dashboard, auctions, media, blogs, plans, payments, saved auctions (read) | Built, **off** in production | `ADMIN_PANEL_APPROVED` |
| Admin Add/Edit/Publish/Unpublish: auctions, images, notices, blogs | Built and tested on a separate local test DB, **off** | `ADMIN_WRITES_APPROVED` + writer account |
| Delete | **Permanently disabled**: UI buttons disabled, API returns 405 for every role, no DELETE grant | none |
| Development no-login preview | Development only, read-only (writes return 405), absent from the production bundle | `ADMIN_DEV_PREVIEW` (dev only) |

**How the requirements are met:**
- **Separate public and admin sign-in.** Public sign-in uses `users`, the `ah_rt` cookie and `JWT_ACCESS_SECRET`. Admin sign-in uses `auctionhub_admins`, the `ah_admin` cookie on path `/api/admin` and `ADMIN_JWT_SECRET`. Each refuses the other's database account.
- **Only ADMIN and SUPER_ADMIN write.** The role comes from the server-side session, re-read on every request. VIEWER gets 403. Role claims in the request are ignored.
- **Writes use the existing tables.** INSERT and UPDATE touch only `auctions`, `auction_images`, `auction_notices` and `blogs`, with optimistic version checks (409 on a conflicting edit). The public site's cache is cleared on save, so changes appear on both the admin panel and the public site. This was tested end to end on the local test DB.
- **No application write uses `hado`.** Each writing feature has its own restricted account and refuses `hado`, `root` and any account broader than its grant file (checked with `SHOW GRANTS`):

| Feature | Account |
|---|---|
| Public sign-in | `auctionhub_app` |
| Admin sign-in | `auctionhub_admin_app` |
| Admin Add/Edit | `auctionhub_writer` |

**Test results (25 Dec 2026, this run):**

| Suite | Result |
|---|---|
| Backend `npm test`, local test DB running | **340/340** pass (updated 25 Dec 2026, later run) |
| Admin persistence on real MySQL (local test DB; no mocked data layer) | **23/23**: `admin.persistence.e2e.test.js` (11) + `admin.writes.db.test.js` (12) |
| Auth session's integration test on real MySQL | **17/17** |
| Frontend unit + component | **10/10 + 127/127** pass |
| Live `/api/auth/status` (development) | registration and sign-in `available: false`. Waiting for: approval, restricted user, migration 001, JWT secret. |

When the local test DB is down, the persistence files now report a skipped test, so a summary can't hide that persistence wasn't checked.

**Admin Add/Edit persistence, proven end to end** (`tests/admin.persistence.e2e.test.js`). It uses the real routers, the real read pool as a SELECT-only `auctionhub_ro`, and the real writer pool as `auctionhub_writer` from the DBA grant file. Every result is reloaded from MySQL and through the APIs.

| Form | Table | API | SQL |
|---|---|---|---|
| New auction | `auctions` | `POST /api/admin/auctions` | INSERT |
| Edit, Publish or Unpublish auction | `auctions` | `PATCH /api/admin/auctions/:id` | UPDATE … WHERE id AND updated_at |
| Add image | `auction_images` | `POST /api/admin/auctions/:id/images` | INSERT |
| Change image | `auction_images` | `PATCH /api/admin/auctions/:id/images` | UPDATE … LIMIT 1 |
| Add notice | `auction_notices` | `POST /api/admin/auctions/:id/notices` | INSERT |
| Change notice | `auction_notices` | `PATCH /api/admin/auctions/:id/notices` | UPDATE … LIMIT 1 |
| New blog post | `blogs` | `POST /api/admin/blogs` | INSERT |
| Edit blog post | `blogs` | `PATCH /api/admin/blogs/:id` | UPDATE |

What the tests show:
- **Admin panel:** new records appear in the admin lists and edit forms straight after saving.
- **Public site:** published auctions, with their images and notices, appear on the public API (`/api/auctions`, `/api/auctions/:id`). Unlisted or unpublished auctions don't.
- **Duplicates:**
  - auction, same bank, title and auction date → 409 `ADMIN_DUPLICATE_AUCTION`;
  - blog, same title → 409 `ADMIN_DUPLICATE_BLOG`;
  - image or notice link already attached → 409 `ADMIN_MEDIA_EXISTS`.
  Two identical saves at once create exactly one row: a MySQL named lock needs no grant.
- **Validation:** 400 with field details.
- **Stale edit:** 409.
- **Database errors:**
  - busy or deadlock → 503 `ADMIN_WRITE_BUSY`;
  - unreachable or refused → 503;
  - rejected values → 400.
  Nothing is ever half-saved.
- **Delete:** 405.

## 2. Pending blockers

### 2.1 Code (development, no database impact)

| # | Item | Needed before |
|---|---|---|
| C1 | ~~Admin insight read pool~~ **Done**: `src/admin/adminReadDb.js`. Plans, payments and saved auctions read through `auctionhub_admin_ro` when `ADMIN_READ_DB_USER` is set, with a SHOW GRANTS column allowlist, a READ ONLY session and the pinned key. Tested on real MySQL with the exact grants file. | — |
| C2 | ~~Persistence tests hidden when the local test DB is down~~ **Done**: they now report a skipped test. | — |
| C3 | ~~The read pool couldn't sign in as a new MySQL 8 account (`caching_sha2_password` needs TLS or the server's public key)~~ **Fixed by the auth session** (`src/config/dbTransport.js`): `DB_SERVER_PUBLIC_KEY` or `DB_SSL_CA`. The DBA must supply the key file ([dba-requirements.md](dba-requirements.md) §2.3). | Phase 2 |

The authentication session has **no code work pending**.

### 2.2 Decisions and approvals

See §3.

### 2.3 Unknown hosting details

None of these is known yet:
- the public HTTPS origin;
- whether the backend runs behind a reverse proxy;
- how the backend is deployed and restarted;
- whether production reaches MySQL through the same SSH tunnel. Every account below assumes host `'localhost'`, which holds only if it does.

### 2.4 Product gap: blogs on the public site

The AuctionHub public site has **no blog page and no blog API**. Posts saved in the admin panel are stored in `blogs` and appear in the admin panel; readers see them only through the other application, which already shows `blogs`. A public blog page would be new work and needs your decision.

### 2.5 Data notes (not blockers)

- 52 auctions end before they start, and 216 have the EMD date after the auction date.
- The admin form applies these date rules only to fields being changed, so these rows can still be edited. The other application may want to correct them.

## 3. Exact approvals required

### From the other application's owner (written)

| # | Approval | For |
|---|---|---|
| X1 | New accounts with `is_verified=0` and `is_email_verified=0` are acceptable, and shared accounts (one email and password for both apps) are agreed | Public sign-in |
| X2 | Public ID format `<first 4 bank letters (1–3 letters padded with X, e.g. SBIX) or PROP><11 digits>`, the rule in AuctionBank's AuctionController for new auctions (O1) | Admin writes |
| X3 | Their caching and re-import behaviour: whether AuctionHub edits can be delayed or overwritten (O2) | Admin writes |
| X4 | Permission for AuctionHub to modify shared `auctions` and `blogs` rows. Blog posts go live on save. (O3) | Admin writes |

### From the AuctionHub owner

| # | Approval |
|---|---|
| A1 | This report and the activation order in §4 |
| A2 | Shared public accounts and the auth package |
| A3 | Migration 001 (`auctionhub_refresh_tokens`) |
| A4 | Migration 002 (`auctionhub_admins`) and the first SUPER_ADMIN (O4) |
| A5 | Audit: the `auctionhub_admin_audit` table, or server log lines as the record (O5) |
| A6 | Allowed media hosts for absolute links: `ADMIN_MEDIA_HOSTS`, for example `chennaibankauction.com` (O6) |
| A7 | Each switch, one at a time: `AUTH_SHARED_ACCOUNTS_APPROVED`, `ADMIN_AUTH_APPROVED`, `ADMIN_PANEL_APPROVED`, `ADMIN_WRITES_APPROVED` |
| A8 | Each live smoke test that writes a real row, and what happens to the test rows afterwards. Delete is off, so only the DBA can remove them. |
| A9 | Building C1. This is development only. |

### From the DBA

Nothing is run without A1 to A4.

| # | Item | Source |
|---|---|---|
| D0 | Backup and baseline (§5) | this report |
| D1 | `auctionhub_ro`: SELECT on the 4 public tables. Replaces `hado` for public reads. | dba-requirements.md §2.1 |
| D2 | `auctionhub_admin_ro`: column-level SELECT for the insight pages | sql/auctionhub_admin_ro.grants.sql |
| D3 | Migration 001, then `auctionhub_app` (in that order) | auth-activation-package.md §1–2 |
| D4 | Migration 002, then `auctionhub_admin_app` (SELECT, INSERT, UPDATE on `auctionhub_admins` only) | admin-auth.md §2 |
| D5 | `auctionhub_writer`, with W1 (host), W2 (RSA public key or CA for the app), W3 (connection cap) | sql/auctionhub_writer.grants.sql, checklist §3 |
| D6 | Only if A5 approves the table: the audit table, plus `GRANT SELECT, INSERT` to the writer | admin-audit-design.md |
| D7 | Every password: at least 24 random characters, handed to the owner outside chat and email | all |
| D8 | The server's RSA public key file or a CA certificate, for every new account | dba-requirements.md §2.3 |

For every account, verify with `SHOW GRANTS FOR …`. It must match the file exactly: the app refuses to run with an account that has more privileges than listed.

### Secrets (the owner generates; never committed or pasted)

- `JWT_ACCESS_SECRET` and `ADMIN_JWT_SECRET`. Each is at least 32 bytes, and they must differ.
- The five account passwords: D1, D2, D3, D4 and D5.

## 4. Recommended activation order

Lowest risk first. Each phase stands alone and can be undone with one switch; writes come last.

| Phase | What | Writes to the shared DB? | Undo |
|---|---|---|---|
| **0. Prepare** | X1–X4 in writing; A1; hosting details (§2.3); build C1 and fix C2 (A9); production build ready but not exposed | No | — |
| **1. Backup and baseline** | D0 (§5) | No | — |
| **2. Remove `hado` from the app** | D1 + D2; set `DB_USER=auctionhub_ro`, the admin read-account settings, and `DB_ALLOW_PRIVILEGED_USER` removed; restart. Check the public pages and `/health`. | No. Read-only accounts only. | Restore the previous `DB_USER`. |
| **3. Hosting** | H1–H7: HTTPS, `NODE_ENV=production`, `CORS_ORIGIN`, `APP_BASE_URL`, `TRUST_PROXY`, secrets in the server environment, `ADMIN_DEV_PREVIEW` removed, `vite build` output served | No | Redeploy the previous build. |
| **4. Public sign-in** | A2, A3; D3; set the auth settings; `AUTH_SHARED_ACCOUNTS_APPROVED=true` last; status check; smoke test with one agreed test account (A8) | Yes: one new `auctionhub_refresh_tokens` table; new `users` rows only | Switch off. The DBA can run the 001 rollback and drop the user. |
| **5. Admin sign-in, read-only panel** | A4; D4; `ADMIN_JWT_SECRET`; provision the first SUPER_ADMIN; `ADMIN_AUTH_APPROVED=true`; sign in, forced password change; then `ADMIN_PANEL_APPROVED=true` with writes still off | Yes, only the new `auctionhub_admins` table | Switch off. |
| **6. Admin writes** | X2–X4 confirmed; A5, A6; D5 (and D6); writer settings; check that the session shows `writeRole: true`, `writesApproved: false`; then `ADMIN_WRITES_APPROVED=true`; smoke test (A8) | Yes: INSERT and UPDATE on the 4 content tables | `ADMIN_WRITES_APPROVED=false`, then revoke the writer. |
| **7. Compare and close** | Re-run the baseline (§5); decide what happens to the test rows | No | — |

Why this order:
- Phase 2 removes the privileged account from the running app before any write path exists.
- Phase 2 is recommended before phase 4 but not required by it: public sign-in uses its own `auctionhub_app` pool, so it could run first if hosting allows.
- Public sign-in comes before admin sign-in because its database impact is smaller (one table, new rows only).
- Admin writes, which change rows the other application owns, come last and need the most outside confirmation.

## 5. Backup and baseline procedure

**Before phase 2. Run by the DBA; read-only on the live database.**

1. **Logical backup.**
   - Command: `mysqldump --single-transaction --routines --triggers --set-gtid-purged=OFF aquection_db | gzip > aquection_db_<date>.sql.gz`.
   - `--single-transaction` gives a consistent snapshot of the InnoDB tables without locking the live application.
   - Store the backup off the database server, encrypted: it contains users and payments.
2. **Prove the backup restores.** Restore it into a scratch schema on the DBA's own server, never a developer machine (personal data). Compare the row counts of every table with production.
3. **Baseline fingerprints.** Record these just before each write phase.
   - Run auth-activation-package.md §7 A and B: `users`, `payments` and `user_saved_auctions`.
   - Then run this, for the content tables:
     ```sql
     SELECT COUNT(*), MAX(id), MAX(updated_at) FROM aquection_db.auctions;
     SELECT COUNT(*), MAX(id) FROM aquection_db.blogs;
     SELECT COUNT(*) FROM aquection_db.auction_images;
     SELECT COUNT(*) FROM aquection_db.auction_notices;
     CHECKSUM TABLE aquection_db.auctions, aquection_db.blogs,
                    aquection_db.auction_images, aquection_db.auction_notices EXTENDED;
     ```
4. **Choose a quiet window.** The other application created 268 auctions in the last 30 days. Ask its team for a window, so differences in step 7 can be attributed.

## 6. Live smoke tests

Each test needs its own approval (A8), and each writes only what is listed.

**Phase 4: public sign-in** (auth-activation-package.md §6)
1. Register one agreed test account. A duplicate gives 409 and a wrong password gives 401.
2. Log in; open the profile (USER/FREE, read-only); refresh; log out, then refresh again (401).
3. Profile edit returns 503.
4. One existing user, with their consent, logs in with their current password.
5. Expected writes: 1 `users` row and a few `auctionhub_refresh_tokens` rows.

**Phase 5: admin sign-in**
1. Sign in as the provisioned SUPER_ADMIN and complete the forced password change.
2. The panel opens read-only; Save is disabled with the reason shown.
3. Negative checks:
   - no cookie → 401;
   - VIEWER write → 403;
   - DELETE → 405;
   - `/api/admin/dev/*` → 401.

**Phase 6: admin writes** (checklist §5 steps 10–11)
1. Create one **unlisted** auction titled as a test, then edit one field.
2. Check the row: `created_by_email`, the `property_id` format, `updated_at`.
3. Check the `[admin-audit]` log line.
4. Check it is **not** on the public site.
5. Publish it, confirm it appears on the public site, then unpublish it.
6. Negative checks:
   - no CSRF header → 403;
   - a stale version → 409;
   - DELETE → 405.

**After each phase:** re-run the §5 baseline. Rows that already existed must match, apart from activity by the other application in the window.

**Rollback in an emergency:** switch the feature off and restart, then revoke the account. The backup from §5 is the last resort; restoring it would also undo the other application's changes since the backup, so only the DBA and both owners together decide that.
