# AuctionHub public registration and login: production activation package

**Audience:** the AuctionHub owner, the DBA, and whoever deploys the backend.
**Status (25 Dec 2026):** code complete and tested; **switched off**. No SQL has been run, no MySQL account exists, and no setting has been changed. Every step below needs the owner's explicit approval first.

**What activation turns on:** registration (new `USER` / `FREE` accounts in the existing `users` table) and sign-in for new and existing users, with sessions, refresh and logout.
**What stays off:** profile edit, password change, password reset and saving/removing properties. They are switched off in code (`src/auth/features.js`), not by a setting, and answer `503 ACCOUNT_CHANGES_UNAVAILABLE`.

---

## 1. Migration 001 (DBA)

File: `backend/migrations/001_auctionhub_auth.up.sql`. It creates **one new table**. It does not alter or write to any existing table.

```sql
CREATE TABLE IF NOT EXISTS auctionhub_refresh_tokens (
  id                BIGINT       NOT NULL AUTO_INCREMENT,
  user_id           BIGINT       NOT NULL,
  family_id         CHAR(36)     NOT NULL,   -- one per sign-in; all rotations share it
  token_hash        CHAR(64)     NOT NULL,   -- SHA-256 of the random token
  remember_me       TINYINT(1)   NOT NULL DEFAULT 0,
  expires_at        DATETIME(6)  NOT NULL,   -- UTC, this token
  family_expires_at DATETIME(6)  NOT NULL,   -- UTC, absolute limit for the whole sign-in
  created_at        DATETIME(6)  NOT NULL,
  used_at           DATETIME(6)  NULL,       -- set when rotated; reuse after this = theft signal
  revoked_at        DATETIME(6)  NULL,
  revoked_reason    VARCHAR(32)  NULL,       -- logout | logout_all | reuse_detected | password_reset
  user_agent        VARCHAR(255) NULL,       -- for the "active sessions" list; no IP address stored
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahrt_token_hash (token_hash),
  KEY idx_ahrt_user (user_id),
  KEY idx_ahrt_family (family_id),
  KEY idx_ahrt_expires (expires_at),
  CONSTRAINT fk_ahrt_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**Rollback** (`001_auctionhub_auth.down.sql`):

```sql
DROP TABLE IF EXISTS auctionhub_refresh_tokens;
```

- **Run as:** a DBA account with `CREATE` and `REFERENCES` on `aquection_db`, never as `auctionhub_app`.
- **Impact:** the foreign key takes a brief metadata lock on `users` (16 rows), so run it at a quiet moment. `ON DELETE CASCADE` removes a user's AuctionHub sessions if the other application deletes that user.
- **Verify:** `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'aquection_db' AND TABLE_NAME = 'auctionhub_refresh_tokens';` returns 1 row.
- Checked against the live schema (read-only): `users.id` is `BIGINT`, the engine is InnoDB and the collation is `utf8mb4_0900_ai_ci`, so they match.
- Not part of activation: migration 003 (`auctionhub_password_resets`), which is needed only if password reset is approved later.

## 2. MySQL account `auctionhub_app` (DBA)

```sql
CREATE USER 'auctionhub_app'@'localhost' IDENTIFIED BY '<generated password>';

-- users: read the columns sign-in needs; insert new accounts. No UPDATE, no DELETE.
GRANT SELECT (id, email, password_hash, full_name, phone_number, role, account_type, plan_expiry_date,
              blocked, locked_until, is_email_verified, created_at, updated_at)
  ON aquection_db.users TO 'auctionhub_app'@'localhost';
GRANT INSERT (email, password_hash, full_name, role, account_type, blocked, copy_count,
              is_email_verified, is_verified, failed_attempt, created_at, updated_at)
  ON aquection_db.users TO 'auctionhub_app'@'localhost';

-- Saved auctions: view only. Listings they point to: read only.
GRANT SELECT ON aquection_db.user_saved_auctions TO 'auctionhub_app'@'localhost';
GRANT SELECT ON aquection_db.auctions            TO 'auctionhub_app'@'localhost';

-- AuctionHub's own sessions table. DELETE is only for purging expired sessions.
GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_refresh_tokens TO 'auctionhub_app'@'localhost';
```

- **Order:** run this **after** migration 001, because MySQL refuses a grant on a table that doesn't exist yet.
- **Password:** generate it with a password manager (at least 24 random characters) and give it to the owner outside chat and email.
- **Host part:** `'localhost'` matches how the backend reaches MySQL today. A read-only check showed that the current connection is matched as `localhost`. Change it only if the connection path changes.
- **Grant exactly this.** The app reads `SHOW GRANTS` and **stays off** if the account can do more. That includes:
  - UPDATE or DELETE on any existing table;
  - access to `payments`, `auctionhub_admins` or any other table;
  - schema-wide or server-wide privileges;
  - `WITH GRANT OPTION`, roles or proxy grants.
- **Check after creating it** (as the DBA): `SHOW GRANTS FOR 'auctionhub_app'@'localhost';` should show USAGE plus the 5 table grants above, and nothing else.

### 2.1 Connection security file (DBA)

MySQL 8 creates accounts with `caching_sha2_password`. Over plain TCP, and the SSH tunnel counts as plain TCP to MySQL, the first sign-in needs TLS or the server's RSA public key. The app never fetches that key over the connection, because anyone in the path could replace it. **Found by the real-MySQL integration test on 25 Dec 2026; without this, `auctionhub_app` would fail to connect on day one** (`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`).

The DBA provides **one** of these files (neither is secret), copied over a trusted channel:
- **The server's RSA public key:** `public_key.pem` from the MySQL data directory, or the value of `SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key';`. The owner sets the path in `AUTH_DB_SERVER_PUBLIC_KEY`.
- **The CA certificate**, if TLS is set up. The owner sets the path in `AUTH_DB_SSL_CA`.

The same file serves the admin accounts (`ADMIN_DB_SERVER_PUBLIC_KEY`, `DB_WRITE_SERVER_PUBLIC_KEY`), or set `DB_SERVER_PUBLIC_KEY` once for all of them.

## 3. Environment settings (owner)

These go in `backend/.env`, or in the production secret store if one is used. Set them **in this order**, and set the approval switch last.

| # | Setting | Value |
|---|---|---|
| 1 | `AUTH_DB_USER` | `auctionhub_app` |
| 2 | `AUTH_DB_PASSWORD` | the password from §2. Never commit it or paste it into chat. |
| 2a | `AUTH_DB_SERVER_PUBLIC_KEY` (or `AUTH_DB_SSL_CA`) | path to the MySQL server's RSA public key file (or its CA certificate) from the DBA (§2.1 below). Without it a new MySQL 8 account cannot sign in at all, and the status says so. `DB_SERVER_PUBLIC_KEY` sets it for every restricted account at once. |
| 3 | `JWT_ACCESS_SECRET` | a new random secret (see below) |
| 4 | `NODE_ENV` | `production` on the production server. In production `/api/auth/status` shows only true/false, not the list of missing items. |
| 5 | `CORS_ORIGIN` | the exact public site origin, e.g. `https://www.example.com`. Several origins are separated by commas. It must match the browser's address bar exactly, or CSRF checks refuse every sign-in. |
| 6 | `APP_BASE_URL` | the public site URL |
| 7 | `TRUST_PROXY` | `true` **only** if the backend runs behind a reverse proxy or load balancer. Otherwise every visitor appears to come from the proxy's IP and shares one rate limit. |
| 8 | `AUTH_SHARED_ACCOUNTS_APPROVED` | `true`, **last**, after every step above is done and approved |

Leave these alone: `BCRYPT_COST` (default 12), and the token and rate-limit settings (defaults are tuned for production). `DB_USER` / `DB_PASSWORD` (the read-only pool) are unaffected.

**Generating `JWT_ACCESS_SECRET`.** Run this on the server or on the owner's machine:

```
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

- It prints 64 characters, which is 48 random bytes; the app requires at least 32.
- It must **differ** from `ADMIN_JWT_SECRET`.
- Store it only in `.env` or the secret store.
- Changing it later signs everyone out within 10 minutes, which is how long access tokens last. Saved sessions stay in the database.

**Production hosting requirements:**
- The site must be served over **HTTPS**. Session cookies are `Secure` and `SameSite=Strict`, so browsers won't keep them over plain HTTP. `localhost` is the only exception.
- Remove `ADMIN_DEV_PREVIEW` from production settings. It is ignored in production anyway.

**Apply the settings.** Restart the backend. In development, `npm run dev` restarts it automatically when `.env` changes. The status updates within 30 seconds.

## 4. Approvals and activation sequence

| Step | Who | What | Approval needed |
|---|---|---|---|
| 0 | Owner | Read this package; choose a quiet time window | — |
| 1 | Other application team | Confirm that new accounts with `is_verified=0` and `is_email_verified=0` are acceptable. All 16 existing users have `is_verified=1`. Confirm that shared accounts are acceptable (the same email and password work in both apps). | **Yes**, written |
| 2 | Owner | Approve shared accounts and this package | **Yes** |
| 3 | Owner or DBA | Take the **baseline** (§7) | — |
| 4 | DBA | Run migration 001 (§1); verify | **Yes** (DBA) |
| 5 | DBA | Create `auctionhub_app` and its grants (§2); verify with `SHOW GRANTS` | **Yes** (DBA) |
| 6 | Owner | Settings 1–7 (§3); restart | **Yes** |
| 7 | Owner | `AUTH_SHARED_ACCOUNTS_APPROVED=true`; restart | **Yes**, final switch |
| 8 | Owner | Check the status (§5) | — |
| 9 | Owner | Live test with one agreed test account (§6) | **Yes**, it writes one real row |
| 10 | Owner or DBA | Compare against the baseline (§7); decide what happens to the test account | — |

**To undo** (any time):
1. Set `AUTH_SHARED_ACCOUNTS_APPROVED=false` and restart. Registration and sign-in return `503` again within 30 seconds, and the forms close.
2. If needed, the DBA runs the rollback in §1 and `DROP USER 'auctionhub_app'@'localhost';`.

Accounts already registered stay in `users` unless their removal is separately approved. `auctionhub_app` can't delete users.

## 5. Checking `/api/auth/status`

```
curl -s https://<site>/api/auth/status
```

Locally, use `curl -s http://localhost:5173/api/auth/status` (through the frontend) or `http://localhost:5000/api/auth/status` (the backend directly).

**Expected after step 7:**

```json
{"success":true,"data":{
  "registration":{"available":true},
  "signIn":{"available":true},
  "passwordReset":{"available":false, ...},
  "accountChanges":{"available":false}}}
```

- `passwordReset` and `accountChanges` must stay **false**.
- Outside production, a feature that isn't available lists what it is waiting for. The common items:

| Item listed | Meaning |
|---|---|
| shared-account approval | `AUTH_SHARED_ACCOUNTS_APPROVED` is not exactly `true` |
| a restricted MySQL user | `AUTH_DB_USER` or `AUTH_DB_PASSWORD` is missing, or set to `hado`/`root` |
| a verified database connection | Neither `AUTH_DB_SERVER_PUBLIC_KEY` nor `AUTH_DB_SSL_CA` (nor the shared `DB_*` ones) is set (§2.1) |
| …that cannot change existing records | The account has more rights than §2. The message names the extra privilege. |
| …has more privileges than allowed | Schema-wide or server-wide rights |
| a reachable database | The tunnel or connection is down, or the password is wrong |
| the approved AuctionHub database migration | `auctionhub_refresh_tokens` doesn't exist |
| a session signing secret | `JWT_ACCESS_SECRET` is missing or shorter than 32 bytes |

**In the browser:**
- The **Register** and **Log in** forms open by themselves once the server reports them available.
- While the server says no, while the check is loading, or if it fails, the forms stay disabled and show a message, plus "Try again" when the check failed.

## 6. Live test procedure (after approval only)

Use **one** agreed test account, e.g. `auctionhub.test+1@<owner's domain>`, with a password made just for the test. This writes **one real row** into `users`.

### 6.1 In the browser (recommended)

| # | Action | Expected |
|---|---|---|
| 1 | Open `/register`, fill in the 4 fields, password of 12+ characters | "Account created", sent to Log in with the email filled in |
| 2 | Register again with the same email | "An account with this email may already exist" (409); nothing created |
| 3 | Log in with a wrong password | "Incorrect email or password" (401) |
| 4 | Log in with the right password | Signed in; dashboard opens |
| 5 | Open Profile | Name, email, plan **FREE**; fields read-only; "Profile editing isn't available yet" |
| 6 | Open Settings | "Changing your password isn't available yet"; signed-in devices listed |
| 7 | Reload the page after 10+ minutes, or open a new tab | Still signed in (refresh worked) |
| 8 | Log out, then press Back or open `/dashboard` | Sent to Log in |
| 9 | An **existing** user (with their consent) logs in with their current password | Signed in; then logs out |

### 6.2 With curl (exact status codes)

Run this from the owner's machine. Replace `B` and `O` for production.

```bash
B=http://localhost:5000/api; O=http://localhost:5173      # O must be listed in CORS_ORIGIN
J=$(mktemp); EMAIL='auctionhub.test+1@<domain>'; PW='<test password, 12+ chars>'
csrf() { curl -s -c "$J" -b "$J" "$B/auth/csrf" | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.csrfToken'; }
T=$(csrf); H=(-s -b "$J" -c "$J" -H "Origin: $O" -H "X-CSRF-Token: $T" -H "Content-Type: application/json")

# 1 register → 201; 2 duplicate → 409 ACCOUNT_EXISTS
curl "${H[@]}" -o /dev/null -w "%{http_code}\n" -X POST "$B/auth/register" -d "{\"fullName\":\"AuctionHub Test\",\"email\":\"$EMAIL\",\"password\":\"$PW\",\"confirmPassword\":\"$PW\"}"
curl "${H[@]}" -w "\n" -X POST "$B/auth/register" -d "{\"fullName\":\"AuctionHub Test\",\"email\":\"$EMAIL\",\"password\":\"$PW\",\"confirmPassword\":\"$PW\"}"
# 3 wrong password → 401 INVALID_CREDENTIALS
curl "${H[@]}" -w "\n" -X POST "$B/auth/login" -d "{\"email\":\"$EMAIL\",\"password\":\"wrong-password-123\"}"
# 4 login → 200 with accessToken (ah_rt cookie stored in $J)
AT=$(curl "${H[@]}" -X POST "$B/auth/login" -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')
# 5 protected route: with token → 200 (role USER, accountType FREE); without → 401
curl -s -H "Authorization: Bearer $AT" "$B/me/profile" -w "\n"
curl -s -o /dev/null -w "%{http_code}\n" "$B/me/profile"
# 6 account changes stay off → 503 ACCOUNT_CHANGES_UNAVAILABLE
curl "${H[@]}" -H "Authorization: Bearer $AT" -w "\n" -X PATCH "$B/me/profile" -d '{"fullName":"Changed"}'
# 7 refresh → 200 (new token, cookie rotated)
curl "${H[@]}" -o /dev/null -w "%{http_code}\n" -X POST "$B/auth/refresh"
# 8 logout → 204; refresh afterwards → 401
curl "${H[@]}" -o /dev/null -w "%{http_code}\n" -X POST "$B/auth/logout"
curl "${H[@]}" -o /dev/null -w "%{http_code}\n" -X POST "$B/auth/refresh"
rm -f "$J"
```

- **Rate limits in production:** 5 registrations per hour per IP, and 10 sign-ins per IP or 5 per email every 15 minutes. A `429` means wait, not failure.
- **Refresh-token reuse** (stolen-token detection) is covered by automated tests. Live, it can be tested by replaying an old `ah_rt` cookie, which ends that sign-in.

## 7. Checking that existing records are unchanged

Run these **read-only** queries (SELECT and CHECKSUM only) with any read account. Run them **before** step 4 (baseline) and **after** step 10. Results contain counts and fingerprints only, no personal data.

```sql
-- A. Existing users: count, newest id, last update, and a fingerprint of every column that matters.
--    Use the max_id from the BASELINE in the "after" run, so new test rows are excluded.
SELECT COUNT(*) AS existing_users, MAX(id) AS max_id, MAX(updated_at) AS last_update,
  BIT_XOR(CRC32(CONCAT_WS('|', id, email, password_hash, IFNULL(full_name,'~'), IFNULL(phone_number,'~'), IFNULL(role,'~'),
    IFNULL(account_type,'~'), IFNULL(plan_expiry_date,'~'), CAST(blocked AS UNSIGNED), IFNULL(CAST(is_verified AS UNSIGNED),'~'),
    IFNULL(CAST(is_email_verified AS UNSIGNED),'~'), IFNULL(locked_until,'~'), IFNULL(updated_at,'~')))) AS fingerprint
FROM aquection_db.users WHERE id <= <baseline max_id>;

-- B. Payments and saved auctions: whole-table checksums and counts.
CHECKSUM TABLE aquection_db.payments, aquection_db.user_saved_auctions EXTENDED;
SELECT (SELECT COUNT(*) FROM aquection_db.payments) AS payments,
       (SELECT COUNT(*) FROM aquection_db.user_saved_auctions) AS saved_auctions;

-- C. Rows created during the test: expect exactly the test account, USER / FREE / not verified / bcrypt cost 12.
SELECT id, role, account_type, CAST(is_verified AS UNSIGNED) AS is_verified,
       CAST(is_email_verified AS UNSIGNED) AS is_email_verified, CAST(blocked AS UNSIGNED) AS blocked,
       LEFT(password_hash, 7) AS hash_prefix, phone_number IS NULL AS no_phone, created_at
FROM aquection_db.users WHERE id > <baseline max_id>;
```

**Pass criteria:**
- A and B return exactly the baseline values.
- C returns only the test account, with `USER`, `FREE`, `0`, `0`, `0`, `$2a$12$` and `1`.

**Caveat:** the other application can legitimately change these tables too, for example when a user upgrades. If a value differs, check the other app's activity in that window before concluding anything. A quiet window avoids this.

The queries were dry-run read-only on 25 Dec 2026 to confirm they work. The real baseline must be taken just before step 4.

Beyond these queries, the MySQL grants in §2 mean `auctionhub_app` **cannot** update or delete existing rows or read `payments`. The app also refuses to run if the account can.

## 8. Remaining blockers

**Blocking activation:**
1. **Other application team's written confirmation** that `is_verified=0` and `is_email_verified=0` on new accounts are acceptable, and that they agree to shared accounts.
2. **Owner approval** of shared accounts and of this package.
3. **DBA:** migration 001 and the `auctionhub_app` account. Neither exists yet.
4. **Secrets:** the `auctionhub_app` password and `JWT_ACCESS_SECRET`. Neither has been generated.
4a. **The MySQL server's public key file (or CA certificate)** from the DBA (§2.1). It is required for the restricted accounts to connect at all.
5. **Production hosting details:** the public HTTPS origin (for `CORS_ORIGIN` and `APP_BASE_URL`), whether there is a reverse proxy (`TRUST_PROXY`), and how the backend is deployed and restarted. None of these are known yet.
6. **Decision on the test account:** keep it, or have the DBA remove it after the test.

**Recommended, not blocking:**
- **Read-only pool account:** the public auction pages read with `hado` (forced read-only). A dedicated `auctionhub_ro` account (`dba-requirements.md` §2.1) would remove that privileged account from the application entirely.
- **Rate limits** are kept in the server's memory. They reset on restart and are per process. They are fine for one server; use a shared store if several run.
- **Lock-out:** AuctionHub honours the other app's `locked_until` but doesn't count failed sign-ins in the other app's columns.
- **Monitoring:** log and alert on sign-in failures, `429`s and `SESSION_REVOKED (reuse)`.
- **Passwords:** consider a breached-password check (the policy is now 12+ characters, a letter and a number, and not common).
