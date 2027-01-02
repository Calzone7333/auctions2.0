# Admin Panel Add/Edit: integration readiness and production activation checklist

**Prepared:** 25 Dec 2026. Review only: no SQL run, no accounts created, no configuration changed, nothing deployed.
**Scope:** Add/Edit for `auctions`, `auction_images`, `auction_notices` and `blogs` (plan: [admin-add-edit-plan.md](admin-add-edit-plan.md); API: [admin-panel.md §3.0](admin-panel.md)).

## 1. Readiness findings

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Works with the separate admin sign-in | **Compatible** | See below |
| 2 | Only signed-in ADMIN and SUPER_ADMIN can add or edit | **Verified** | See below |
| 3 | Writer grants complete | **Sufficient for the approved scope**; 4 production items below | §3 |
| 4 | Live write switches off | **Verified** | See below |
| 5 | Delete disabled at UI, API and database | **Verified** | See below |
| 6 | The development preview can't write | **Verified** | See below |
| 7 | Remaining requirements | Listed | §4 |
| 8 | No conflict with the other session's files | **Verified** | See below |

**1. Compatibility with the admin sign-in.**
- Uses the other session's `requireAdminSession` (`req.admin` reloaded from `auctionhub_admins` on every request), `requireCsrf`, and the shared `ah_csrf` cookie.
- The `ah_admin` cookie path `/api/admin` covers the write routes.
- Migration 002 defines `role ENUM('VIEWER','ADMIN','SUPER_ADMIN')` and a required `email`, which become the write role check and `created_by_email`.
- An account that must change its password is stopped by `requireAdminSession` (403) before any write.
- None of those files has changed since the Add/Edit work: they were last modified 13:04–13:34, before it started.
- Combined suites pass: backend 308/308, frontend 126 + 10.

**2. Only ADMIN and SUPER_ADMIN can write.**
- No session → 401. VIEWER → 403 `ADMIN_WRITE_FORBIDDEN`.
- The role is read from the server session, never from the request: body, query or header claims are ignored.
- Tests: `tests/admin.writes.routes.test.js` and `admin.security.test.js`.
- Live: no session → 401; a forged cookie → refused (503: sign-in is off).

**4. Live write switches are off.** `backend/.env` sets none of the following, so each takes its default:

| Setting | Default |
|---|---|
| `ADMIN_WRITES_APPROVED` | false |
| `ADMIN_PRICING_WRITES_APPROVED` | false |
| `ADMIN_PANEL_APPROVED` | false |
| `ADMIN_AUTH_APPROVED` | false |
| `DB_WRITE_USER` | no writer configured |

`/settings` reports `writesEnabled: false, deleteEnabled: false`.

**5. Delete is disabled at every level.**
- API: `DELETE`/`PUT` → 405 on every admin path, even for SUPER_ADMIN.
- Database: the proposed grants include no DELETE. The local test proved MySQL refuses DELETE, DDL and changes to read-only columns.
- UI: the Delete buttons are disabled.
- Production bundle: contains no delete call.

**6. The development preview can't write.**
- Every non-GET request on `/api/admin/dev/*` → 405 (live: 16 of 16 attempts refused). This holds even when writes are approved (tested).
- The preview session has no admin id and `features.writes: false`, so its forms keep Save disabled.
- Production bundle: 0 traces of the preview.

**8. No conflict with the other session's files.**
- Not edited:
  - `src/adminAuth/**`
  - `requireAdminSession.js`
  - `auth/csrf.js`
  - `routes/index.js`
  - `docs/admin-auth.md`
  - `migrations/**`
- Shared files: `package.json` (2 scripts added), `.env.example` (lines added in the admin panel section), and one test block in `tests/admin.security.test.js` (the other session was told).
- Not by this session: the commented-out preview banner in `AdminLayout.jsx`, left as found.

## 2. Verification summary (25 Dec 2026)

| Suite | Result |
|---|---|
| Backend `npm test` (local test DB running) | 308/308 |
| Persistence on the separate local test DB (`tests/admin.writes.db.test.js`) | 12/12 |
| Frontend unit + component | 10/10 + 126/126 |
| `vite build` | OK. Production bundle: 0 matches for `admin/dev`, `devPreview`, `Development preview`, `No sign-in`, `ADMIN_DEV_PREVIEW`; no delete calls. |
| Live dev server | Preview writes 405 (16/16); signed-in API 401 without a session; switches report off |

## 3. Writer grants review ([sql/auctionhub_writer.grants.sql](sql/auctionhub_writer.grants.sql))

**Complete for the approved scope.**
- The exact file was applied to the local test database, and every Add/Edit path succeeded with it, including:
  - writing a gallery or notice row (its foreign key needs no extra privilege);
  - reading the record back;
  - checking the version;
  - `SHOW GRANTS`, which an account can always run on itself.
- A test fails if the code ever writes a column the file doesn't grant.

Before running the file, the DBA should settle these points:

| # | Item | Why |
|---|---|---|
| W1 | **Account host** is `'localhost'` | Correct only if the app reaches MySQL through the SSH tunnel or on the DB host. If production connects from elsewhere, use that host's address. Never `'%'`. |
| W2 | **Password exchange** | Export the server key for `DB_WRITE_SERVER_PUBLIC_KEY` (`SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key'`), or provide a CA for `DB_WRITE_SSL_CA`. The app refuses to start writes without one. Optionally add `REQUIRE SSL`. |
| W3 | **Connection cap** (recommended) | `ALTER USER … WITH MAX_USER_CONNECTIONS 10` (the app uses at most 4) |
| W4 | **Audit table grant** | Only if the audit table is approved: `GRANT SELECT, INSERT ON auctionhub_admin_audit` ([admin-audit-design.md](admin-audit-design.md)). Never UPDATE or DELETE. |

**Not missing, deliberately absent:**
- DELETE;
- any privilege on `users`, `payments`, `user_saved_auctions`, `flyway_schema_history` or `auctionhub_admins`;
- UPDATE on `id`, `property_id`, `created_at`, `created_by_email`;
- any server-wide or schema-wide privilege.

## 4. Remaining requirements

**Owner approvals**

| # | Item |
|---|---|
| O1 | Other application's owner confirms the public-ID format (`<first 4 bank letters (1–3 letters padded with X, e.g. SBIX) or PROP><11 digits>`, the rule in AuctionBank's AuctionController). |
| O2 | Other application's owner confirms its caching and re-import behaviour (whether our edits are delayed or overwritten). |
| O3 | Other application's owner gives permission to modify shared `auctions` and `blogs` rows. Blog posts go live on save. |
| O4 | Approve migration 002 and the first SUPER_ADMIN (the other session's area). |
| O5 | Audit: approve the audit table, or accept log lines as the record. |
| O6 | Hosts allowed for absolute image/notice links. `ADMIN_MEDIA_HOSTS` is unset, so only `www.madrasauction.com` (from `MEDIA_BASE_URL`) is allowed. The 13 existing links on `chennaibankauction.com` keep working, but new links there would be refused. |
| O7 | Turn on `ADMIN_AUTH_APPROVED`, `ADMIN_PANEL_APPROVED` and `ADMIN_WRITES_APPROVED`, in that order (§5). |

**DBA**

| # | Item |
|---|---|
| D1 | Run migration 002 and create the admin sign-in account (the other session's grant file). |
| D2 | Create `auctionhub_writer` from the reviewed grant file, with W1–W3 applied. |
| D3 | Supply the RSA public key or CA (W2). |
| D4 | If O5 approves it: create the audit table and its grant (W4). |
| D5 | Recommended: a SELECT-only account to replace `hado` for the read pool (`DB_ALLOW_PRIVILEGED_USER` is `true` today, which is acceptable only in development). |

**Production hosting**

| # | Item |
|---|---|
| H1 | `NODE_ENV=production`, and `ADMIN_DEV_PREVIEW` removed. The preview refuses to start in production anyway. |
| H2 | HTTPS end to end: the `ah_admin` and `ah_csrf` cookies are `Secure` and `SameSite=Strict`. |
| H3 | `CORS_ORIGIN` = the production site origin; it's also the CSRF Origin allow-list. |
| H4 | `TRUST_PROXY` set correctly behind the reverse proxy, so rate limits see real client IPs. |
| H5 | Secrets only in the server's environment: `DB_WRITE_PASSWORD`, key paths, the admin JWT secret. Never in the repository. |
| H6 | Keep the server logs: they hold the access lines and `[admin-audit]` lines until there's an audit table. |
| H7 | Build the frontend with `vite build` only, never the dev server. |
| H8 | A database backup taken before the first live write. |

## 5. Production activation checklist (in order; each step needs the named approval)

1. ☐ **O1–O3:** written confirmation from the other application's owner.
2. ☐ **Backup** of `aquection_db` (H8).
3. ☐ **D1 + O4:** migration 002, the admin sign-in account and the first SUPER_ADMIN (the other session's runbook).
4. ☐ **D2 + D3:** writer account created. Then check:
   - `SHOW GRANTS FOR 'auctionhub_writer'@'<host>'` matches the file;
   - no DELETE;
   - no `users` or `payments`.
5. ☐ **D4 / O5:** audit decided (table + grant, or log retention per H6).
6. ☐ **Hosting:** H1–H7 in place. Set `DB_WRITE_USER`, `DB_WRITE_PASSWORD`, `DB_WRITE_SERVER_PUBLIC_KEY` or `DB_WRITE_SSL_CA`, and `ADMIN_MEDIA_HOSTS` (O6).
7. ☐ **Turn on sign-in only:** `ADMIN_AUTH_APPROVED=true`, `ADMIN_PANEL_APPROVED=true`, `ADMIN_WRITES_APPROVED` still `false`. Sign in as SUPER_ADMIN. Confirm that `/api/admin/session` shows `writeRole: true`, `writesApproved: false`, and that Save is disabled with the switch reason.
8. ☐ **Check the writer before the switch:** `/api/admin/settings` → `adminPanel.writesEnabled: false`. The writer check is exercised at step 9.
9. ☐ **O7: `ADMIN_WRITES_APPROVED=true`**, then restart. The session should show `writes: true, writerReady: true`. If `writerReady` is false, stop and fix the grants.
10. ☐ **Smoke test on live data (one record):**
    1. Create one auction **unlisted**, titled clearly as a test.
    2. Edit one field.
    3. Confirm the database row: `created_by_email` is the admin, `property_id` follows the format, `updated_at` changed.
    4. Confirm the `[admin-audit]` lines.
    5. Confirm it does **not** appear on the public site while unlisted.
    6. Leave it unlisted. Delete is off, so the row stays; the owner decides whether the DBA removes it by hand.
11. ☐ **Negative checks on production:**
    - VIEWER → 403;
    - DELETE → 405;
    - a request without the CSRF header → 403;
    - `/api/admin/dev/*` → 401.
12. ☐ **Rollback plan:** set `ADMIN_WRITES_APPROVED=false` and restart. Writes stop at once; reads are unaffected. Revoking the writer account is the second line.
