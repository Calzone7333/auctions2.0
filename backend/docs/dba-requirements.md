# AuctionHub: what the DBA and AWS need to provide

**Audience:** the database administrator and whoever manages AWS for AuctionHub.
**Status (25 Dec 2026):** none of this has been done. AuctionHub registration and login answer `503` until every item below (except SES, which only password reset needs) is in place, and nothing is written before then.

---

## 1. Why

AuctionHub shares `aquection_db` with another live application. Today it connects as `hado`, which has every privilege on the whole MySQL server (`SUPER`, `DROP`, `CREATE USER`, `WITH GRANT OPTION`…). AuctionHub will not write with that account: the code refuses `hado` and `root` for writes, and refuses any account whose grants are server-wide or schema-wide.

## 2. Restricted MySQL users

Please create two users. Choose strong, generated passwords and give them to the owner **outside chat** (password manager or secrets store).

> **Admin panel accounts are separate** and documented by the admin panel: `auctionhub_admin_ro` (read-only insight pages; column-level, no customer contact columns) in `docs/sql/auctionhub_admin_ro.grants.sql`, `auctionhub_admin_app` (admin sign-in) in `docs/admin-auth.md` §2, and `auctionhub_writer` (admin Add/Edit) in `docs/sql/auctionhub_writer.grants.sql`. None of them replaces or widens the two accounts below. The rollout order for all accounts is in `docs/production-readiness-report.md`.

### 2.1 `auctionhub_ro`: public auction data (read-only)

```sql
CREATE USER 'auctionhub_ro'@'localhost' IDENTIFIED BY '<generated>';
GRANT SELECT ON aquection_db.auctions        TO 'auctionhub_ro'@'localhost';
GRANT SELECT ON aquection_db.auction_images  TO 'auctionhub_ro'@'localhost';
GRANT SELECT ON aquection_db.auction_notices TO 'auctionhub_ro'@'localhost';
GRANT SELECT ON aquection_db.blogs           TO 'auctionhub_ro'@'localhost';
```

Used as `DB_USER` / `DB_PASSWORD`. The app also forces its sessions to `READ ONLY`.

### 2.2 `auctionhub_app`: sign-in and registration (minimum grants)

**Revised 25 Dec 2026 (minimum-change plan).** Until separately approved, signing in and registering must not change any existing record: profile edit, password change, password reset and saving properties are switched off in code (`src/auth/features.js`). So this account gets **no UPDATE and no DELETE on any existing table**.

```sql
CREATE USER 'auctionhub_app'@'localhost' IDENTIFIED BY '<generated>';

-- users: read the columns sign-in needs; insert new accounts. No UPDATE, no DELETE.
GRANT SELECT (id, email, password_hash, full_name, phone_number, role, account_type, plan_expiry_date,
              blocked, locked_until, is_email_verified, created_at, updated_at)
  ON aquection_db.users TO 'auctionhub_app'@'localhost';
GRANT INSERT (email, password_hash, full_name, role, account_type, blocked, copy_count,
              is_email_verified, is_verified, failed_attempt, created_at, updated_at)
  ON aquection_db.users TO 'auctionhub_app'@'localhost';

-- Saved auctions: view only (dashboard), and the listings they point to.
GRANT SELECT ON aquection_db.user_saved_auctions TO 'auctionhub_app'@'localhost';
GRANT SELECT ON aquection_db.auctions            TO 'auctionhub_app'@'localhost';

-- AuctionHub's own sessions table (after migration 001). DELETE only for purging expired sessions.
GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_refresh_tokens TO 'auctionhub_app'@'localhost';
```

What this account **cannot** do: update or delete any existing row in `users`, `user_saved_auctions` or `auctions`; change `role`, `blocked`, `account_type`, `email` or any password; read `reset_password_token`, `email_verification_token`, `payments` or `auctionhub_admins`; run DDL.

**The app enforces this.** Before allowing sign-in or registration it reads `SHOW GRANTS` and refuses to start writing (status lists "a restricted MySQL user that cannot change existing records") if the account has anything beyond the grants above: UPDATE or DELETE on an existing table, other tables, schema-wide or server-wide privileges, `WITH GRANT OPTION`, roles or proxy grants (`src/auth/authGrants.js`). Please grant exactly what is listed.

**Later, only if approved:** password reset needs migration 003 and `GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_password_resets`. Profile edit and password change would need `UPDATE (password_hash, full_name, phone_number, updated_at)` on `users`, and saving properties `INSERT, DELETE` on `user_saved_auctions`; those also need a code change, so don't grant them now.

Used as `AUTH_DB_USER` / `AUTH_DB_PASSWORD`.

### 2.3 Connection security file (needed for every new account)

New MySQL 8 accounts use `caching_sha2_password`. Over plain TCP, including the SSH tunnel, the app needs TLS or the server's RSA public key to sign in, and it never fetches the key over the connection. Please provide **one** of these files over a trusted channel (neither is secret):
- the server's `public_key.pem` (MySQL data directory), or the output of `SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key';`;
- or the CA certificate, if TLS is configured.

The owner sets its path in `DB_SERVER_PUBLIC_KEY` (or `DB_SSL_CA`), which covers `auctionhub_ro`, `auctionhub_app` and the admin accounts. Without it, `auctionhub_app` fails to connect (`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`); this was found by the local real-MySQL test on 25 Dec 2026.

> `'localhost'` assumes the app reaches MySQL through the SSH tunnel, so the server sees it as local. Adjust the host part if that changes.

## 3. Migration `001_auctionhub_auth`

- **Files:** `backend/migrations/001_auctionhub_auth.up.sql` (create) and `.down.sql` (rollback).
- **What it creates:** one new table, `auctionhub_refresh_tokens` (sign-in sessions). No existing table is altered and no row is written. (Revised 25 Dec 2026: `auctionhub_password_resets` moved to migration 003, which is **not** part of activation; earlier, `auctionhub_email_verifications` was removed. The migration had not been run.)
- **Run as:** a DBA account with `CREATE` and `REFERENCES` on `aquection_db`, not as `auctionhub_app`.
- **Impact:** the foreign key to `users(id)` takes a brief metadata lock (16 rows today), so pick a quiet moment. `ON DELETE CASCADE` cleans up AuctionHub sessions if the other app deletes a user.
- **Verify:** `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auctionhub_refresh_tokens';` returns 1 row. The app re-checks this itself (read-only) before allowing registration.
- **Rollback:** `001_auctionhub_auth.down.sql` (`DROP TABLE IF EXISTS auctionhub_refresh_tokens;`). Accounts already registered stay in `users`.

## 4. AWS SES (password reset only)

Registration and login do **not** need email (decision 25 Dec 2026). Email is needed only for "Forgot password"; until it is set up, password reset answers `503 PASSWORD_RESET_UNAVAILABLE`.

| Item | Detail |
|---|---|
| Region | e.g. `ap-south-1` (Mumbai) → `AWS_SES_REGION` |
| Sending identity | A verified domain (DKIM + SPF + DMARC records) and a from address such as `no-reply@<domain>` → `EMAIL_FROM` |
| Production access | Move the SES account out of the sandbox, or it can only mail verified addresses |
| Credentials | An IAM role or user allowed only `ses:SendEmail` from that identity. Prefer a role on the server; never put keys in the repository |
| Bounces/complaints | An SNS topic or configuration set to record them (recommended) |
| App side (still to build) | Install the SES client (`@aws-sdk/client-sesv2`), implement the mailer, then set `EMAIL_PROVIDER=ses`. Until then the app reports email as **not configured**, even if the variables are set |

## 5. Owner approval

Registration and login create and use **shared accounts**: an AuctionHub account is a row in the same `users` table the other application uses, so the same email and password work in both. When you approve this, set:

```
AUTH_SHARED_ACCOUNTS_APPROVED=true
```

New AuctionHub accounts get `role='USER'`, `account_type='FREE'`, `blocked=0`, `copy_count=0`, `is_email_verified=0`, `is_verified=0` and `failed_attempt=0`, with timestamps in UTC. Please confirm with the other application's team that `is_verified=0` and `is_email_verified=0` are safe defaults for them.

## 6. Settings summary (`backend/.env`)

| Variable | Value |
|---|---|
| `DB_USER` / `DB_PASSWORD` | `auctionhub_ro` |
| `AUTH_DB_USER` / `AUTH_DB_PASSWORD` | `auctionhub_app` |
| `AUTH_SHARED_ACCOUNTS_APPROVED` | `true`, only after approval |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `AWS_SES_REGION` | `ses`, verified from address, region (password reset only) |
| `JWT_ACCESS_SECRET` | random secret of at least 32 bytes, generated by the owner |
| `APP_BASE_URL` | public site URL used in password-reset links |

## 7. Before calling registration "working"

Registration counts as working only after an **approved end-to-end test**: one agreed test account is created through the website, the user logs in with it and opens a protected auction's full details, logs out, and the row is checked (with the DBA) to have the expected values (`is_email_verified=0`, no phone number) and a `$2a$12$` hash. The test account is then removed or kept as agreed.
