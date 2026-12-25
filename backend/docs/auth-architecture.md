# AuctionHub: authentication and authorization plan

**Status (25 Dec 2026):** Built and tested with in-memory repositories; switched off (503) until the external prerequisites in `dba-requirements.md` are in place. No database changes have been made.

> **Revision, 25 Dec 2026: minimum-change activation plan.** This supersedes the table, grant and feature details below where they differ:
> - New passwords need **at least 12 characters** (plus a letter and a number, not common, not personal). Sign-in still accepts existing, shorter passwords.
> - **Account changes are off** in code (`src/auth/features.js`, not an environment switch): profile edit, password change, password reset and adding/removing saved auctions answer `503 ACCOUNT_CHANGES_UNAVAILABLE`, and the UI hides them. Registration only INSERTs new `USER`/`FREE` rows; sign-in only reads `users` and writes `auctionhub_refresh_tokens`. No existing row is changed.
> - Migration 001 creates **only** `auctionhub_refresh_tokens`. `auctionhub_password_resets` moved to the separate migration 003, needed only when password reset is approved.
> - The app account gets **no UPDATE or DELETE on existing tables** (`dba-requirements.md` §2.2), and the prerequisite check refuses any account with more (`src/auth/authGrants.js`).
>
> **Revision, 25 Dec 2026: email-free registration.** The owner decided that registration has exactly four fields (full name, email, password, confirm password), with **no mobile number, no terms checkbox, no OTP and no email verification**. The changes:
> - `POST /api/auth/register` accepts exactly `{ fullName, email, password, confirmPassword }` (any other key → 400). It replies `201 { message, nextStep: "LOGIN", email }`, and the user then logs in; no session is created at registration.
> - One `INSERT INTO users`. `phone_number` is left NULL, and `is_email_verified` is stored as `0` because email ownership is not proven. Login does not require a verified email.
> - Duplicate check: email only (the unique index on `users.email` also catches races).
> - Registration now needs the same prerequisites as sign-in (approval, restricted DB user, migration, JWT secret). **AWS SES is no longer a registration prerequisite**; it is needed only for password reset.
> - Removed: `POST /api/auth/verify-email`, the `auctionhub_email_verifications` table (dropped from the unexecuted migration 001) and the verification-link setting.
> - Risk accepted by the owner: an email address can be registered by someone who doesn't own it. Mitigations are the duplicate check, the registration rate limit, and `is_email_verified=0` for the other application.
>
> Sections below that mention mobile numbers at registration, the terms checkbox or email verification describe the earlier proposal.
**Based on:** read-only inspection of `aquection_db` on 24 Dec 2026, using counts and formats only. No emails, names, phone numbers, hashes or tokens were read or printed.

---

## 1. Database compatibility report

### 1.1 What the database shows

| Check | Finding | Consequence |
|---|---|---|
| **Is the other application live?** | 13 other open connections from the same MySQL user (`hado`), some idle for ~5 hours, which looks like a connection pool. There are also Flyway history and Hibernate-style key names | **Yes, almost certainly.** Every write we make lands in its live data |
| **Who are the 16 users?** | Created Feb–Nov 2026. 7 `ADMIN`, 9 `USER`; 2 `PREMIUM` | They are the other app's accounts. A shared `users` table means **one account works in both apps** |
| **Password storage** | All 16 are bcrypt `$2a$`, cost 10 (10 users) and 12 (6 users), 60 characters | This is Spring Security's `BCryptPasswordEncoder`. **We must use bcrypt, not Argon2id**, or users registered on AuctionHub couldn't sign in to the other app (and the reverse) |
| Email | Unique index; all stored lowercase and trimmed | Compatible. We normalise to lowercase and trimmed too |
| **Mobile number** | `phone_number` is **empty for all 16 users** and has **no unique index** | The other app doesn't collect it. A duplicate-mobile check is possible in our code, but MySQL won't enforce it (§1.3) |
| Roles | `role ENUM('USER','ADMIN')`; `account_type ENUM('FREE','PREMIUM')` + `plan_expiry_date` | RBAC builds on these. We add no new roles |
| Account status | `blocked` (none blocked); `is_verified` true for all; `is_email_verified` true for 14, false for 2 | We read these and block access accordingly (§5.2) |
| Lockout columns | **Two sets exist:** `failed_attempt` + `lock_time` (4 users have `failed_attempt = 0`) and `failed_login_attempts` + `locked_until` (never used) | The other app uses `failed_attempt`/`lock_time`, but its rules (limit, duration) aren't visible. **We don't write either set** (§6) |
| Email verification | `email_verification_token` is a **plaintext UUID** (2 users); `email_verification_expiry` never set | That is the other app's flow. We leave it alone |
| Password reset | `reset_password_token` / `_expiry` exist, none in use | The other app probably stores reset tokens in plaintext. We don't reuse these columns (§1.4) |
| Columns that must be set on insert | `email`, `password_hash`, `blocked`, `copy_count` are NOT NULL **with no defaults**; `created_at`/`updated_at` also have no defaults | Registration must set every one of them explicitly |
| Triggers / procedures / events | None | Nothing runs automatically on insert |
| Session / refresh-token storage | **No table exists** | Persistent, revocable refresh tokens need a new table (§1.4) |
| Recently viewed | No table | Kept in the browser (§7) |
| Terms acceptance | No column | It can't be recorded in the database without a new table (§1.4) |

### 1.2 ⚠️ Security finding: the database account has full server privileges

`SHOW GRANTS` shows that `hado` holds **every privilege on every database**: `SUPER`, `DROP`, `ALTER`, `CREATE USER`, `FILE`, `SHUTDOWN`, `WITH GRANT OPTION` and more. If this web backend were ever compromised, an attacker could drop or alter the other app's data, read server files, or create MySQL users.

**Recommendation (needs your or the DBA's action, not mine):** create a dedicated MySQL user for AuctionHub with only what it needs:

```sql
-- PROPOSAL ONLY. Not executed.
CREATE USER 'auctionhub_app'@'localhost' IDENTIFIED BY '<strong generated password>';
GRANT SELECT ON aquection_db.auctions        TO 'auctionhub_app'@'localhost';
GRANT SELECT ON aquection_db.auction_images  TO 'auctionhub_app'@'localhost';
GRANT SELECT ON aquection_db.auction_notices TO 'auctionhub_app'@'localhost';
GRANT SELECT ON aquection_db.blogs           TO 'auctionhub_app'@'localhost';
GRANT SELECT, INSERT, UPDATE (full_name, phone_number, password_hash, updated_at) ON aquection_db.users TO 'auctionhub_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON aquection_db.user_saved_auctions TO 'auctionhub_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_refresh_tokens   TO 'auctionhub_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON aquection_db.auctionhub_password_resets  TO 'auctionhub_app'@'localhost';
```

(Column-level `UPDATE` stops this app from ever changing `role`, `blocked`, `account_type` or `email`.) Separately: the current `hado` password was pasted into this chat earlier, so it should be changed.

### 1.3 Can the existing `users` table support AuctionHub registration and login?

**Yes, with conditions.** No change to the `users` table is needed.

| Requirement | Supported? | How |
|---|---|---|
| Full name, email, password | ✅ | `full_name`, `email` (unique), `password_hash` (bcrypt) |
| Mobile number | ✅ stored, ⚠️ uniqueness only checked in code | `phone_number`, normalised to `+91XXXXXXXXXX`. Checked inside a transaction; two simultaneous sign-ups with the same number could still slip through. A unique index would mean altering the other app's table, which we **don't recommend** |
| Duplicate email | ✅ | MySQL unique index, plus a friendly check first |
| Account status | ✅ | `blocked`, `locked_until`, `is_email_verified` |
| Roles | ✅ | `role` (`USER`/`ADMIN`) |
| Terms acceptance record | ❌ | Needs table C (optional) or is enforced only at sign-up time |
| Refresh tokens | ❌ | Needs table A |
| Password reset | ⚠️ | Columns exist, but sharing them with the other app is risky. Table B recommended |

**Values a new AuctionHub user gets:**
`role='USER'`, `account_type='FREE'`, `blocked=0`, `copy_count=0`, `is_verified=1`, `is_email_verified=0`, `failed_attempt=0`, `created_at=updated_at=UTC_TIMESTAMP(6)`, and all token columns NULL.
These copy the patterns in the existing rows. **The other app may treat `is_email_verified=0` as "can't sign in"** (decision A2).

### 1.4 Migration proposal: new tables only, nothing existing is altered

All new tables carry an `auctionhub_` prefix so it's obvious which app owns them. They reference `users.id`, which needs no change to `users`, and the other app won't notice them. **They are not created yet.**

```sql
-- PROPOSAL ONLY. Not executed. Requires your approval.

-- A. Refresh tokens: required for revocable sessions, rotation and reuse detection
CREATE TABLE auctionhub_refresh_tokens (
  id               BIGINT       NOT NULL AUTO_INCREMENT,
  user_id          BIGINT       NOT NULL,
  family_id        CHAR(36)     NOT NULL,             -- one per sign-in; all rotations share it
  token_hash       CHAR(64)     NOT NULL,             -- SHA-256 of the random token; the raw token is never stored
  remember_me      TINYINT(1)   NOT NULL DEFAULT 0,
  expires_at       DATETIME(6)  NOT NULL,             -- this token's expiry
  family_expires_at DATETIME(6) NOT NULL,             -- absolute limit for the whole sign-in
  created_at       DATETIME(6)  NOT NULL,
  used_at          DATETIME(6)  NULL,                 -- set when rotated
  revoked_at       DATETIME(6)  NULL,
  revoked_reason   VARCHAR(32)  NULL,                 -- logout, logout_all, reuse_detected, password_reset
  user_agent       VARCHAR(255) NULL,                 -- shown on "active sessions"; no IP stored
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahrt_token_hash (token_hash),
  KEY idx_ahrt_user (user_id),
  KEY idx_ahrt_family (family_id),
  KEY idx_ahrt_expires (expires_at),
  CONSTRAINT fk_ahrt_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- B. Password resets: keeps our reset flow fully separate from the other app's reset_password_token column
CREATE TABLE auctionhub_password_resets (
  id          BIGINT      NOT NULL AUTO_INCREMENT,
  user_id     BIGINT      NOT NULL,
  token_hash  CHAR(64)    NOT NULL,                   -- SHA-256; the raw token exists only in the email link
  expires_at  DATETIME(6) NOT NULL,                   -- created_at + 30 minutes
  used_at     DATETIME(6) NULL,
  created_at  DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_ahpr_token_hash (token_hash),
  KEY idx_ahpr_user (user_id),
  CONSTRAINT fk_ahpr_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- C. (Optional) Terms acceptance: only if you need a record of consent
CREATE TABLE auctionhub_terms_acceptances (
  user_id      BIGINT      NOT NULL,
  terms_version VARCHAR(20) NOT NULL,
  accepted_at  DATETIME(6) NOT NULL,
  PRIMARY KEY (user_id, terms_version),
  CONSTRAINT fk_ahta_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**Impact on the other app:** none on its tables or columns. Creating a foreign key takes a brief metadata lock on `users`, a fraction of a second at 16 rows. `ON DELETE CASCADE` means that if the other app deletes a user, that user's AuctionHub sessions disappear too, which is what we want.
**Rollback:** `DROP TABLE auctionhub_terms_acceptances, auctionhub_password_resets, auctionhub_refresh_tokens;` removes the change completely.
**How it would be applied:** one reviewed SQL file in `backend/migrations/001_auctionhub_auth.sql`, run once by you or with your explicit go-ahead. It is never run automatically at startup.

**If no new tables are allowed:** login can still work with stateless refresh tokens. Logout then only clears the browser cookie, and stolen refresh tokens **can't be revoked or reuse-detected** until they expire. That falls short of the Phase 3 requirements, so it's not recommended.

---

## 2. Architecture

```
Browser (React)                                   Express API                                MySQL
─────────────────                                 ───────────                                ─────
AuthContext                                       /api/auth/*  ── auth.controller
  accessToken: in memory only  ──Authorization──▶   requireAuth  (verify JWT, reload user)   users
  user: from /auth/me                               requirePermission (future)               auctionhub_refresh_tokens
api.js (axios)                                    services/                                  auctionhub_password_resets
  · adds Bearer token                               auth.service    tokens.service           user_saved_auctions
  · on 401 → POST /auth/refresh once, retry         password.service mail.service            auctions
  · sends X-CSRF-Token on cookie routes           repositories/  (only place with SQL)
Cookies (set by API, JS can't read the first):      users.repo  refreshTokens.repo  resets.repo  savedAuctions.repo
  ah_rt   HttpOnly; Secure; SameSite=Strict; Path=/api/auth
  ah_csrf Secure; SameSite=Strict (readable, double-submit)
```

**Backend modules (fits the existing structure):**

```
src/config/env.js              + JWT_ACCESS_SECRET, JWT_ISSUER, ACCESS_TTL, REFRESH_TTL…, SMTP_* (optional)
src/config/security.js         cookie options, CORS, rate-limit settings in one place
src/routes/auth.routes.js      src/controllers/auth.controller.js
src/routes/me.routes.js        src/controllers/me.controller.js
src/services/auth.service.js   register, login, logout, refresh
src/services/token.service.js  JWT sign/verify, refresh create/rotate/revoke
src/services/password.service.js  bcrypt hash/verify, policy check
src/services/mail.service.js   only enabled when SMTP is configured
src/repositories/*.repo.js     parameterised SQL; explicit column lists, never SELECT *
src/middleware/requireAuth.js  csrf.js  rateLimit.js  validate.js
src/validation/auth.schemas.js zod schemas shared by all auth routes
src/auth/permissions.js        role → permission table (§5)
tests/                         node:test + supertest; in-memory repositories (no database writes)
```

**New dependencies:** `bcryptjs` (pure JS, so no native build on Windows), `jose` (JWT), `zod` (validation), `express-rate-limit`, `cookie-parser`; `nodemailer` only if an email provider is approved; dev-only: `supertest`.

---

## 3. Flows

### 3.1 Registration

*(Revised 25 Dec 2026; see the note at the top.)*

1. The form validates fields as you type: name 2–100 characters; email format; password policy (§6.1); confirm password matches.
2. `POST /api/auth/register` → rate limited, CSRF-checked, body validated with zod (unknown fields rejected).
3. Normalise: trim name and collapse spaces; email to lowercase and trimmed.
4. Read-only duplicate check on email. If found, return a **generic** conflict response (below). Otherwise one INSERT with the values in §1.3 (no phone number, `is_email_verified=0`) and a bcrypt hash at cost 12.
5. If the email unique index still fires (a race), return the same generic response.
6. Response `201`: `{ success: true, data: { message, nextStep: "LOGIN", email } }`. No user id, token or cookie is returned; the frontend opens Login with the email filled in.

**Account enumeration trade-off:** the requirement to report a duplicate email lets someone test whether an email is registered. Mitigation: a strict rate limit on `/register` (§6.3) and wording like "An account with these details may already exist. Try signing in or resetting your password."

### 3.2 Login

1. `POST /api/auth/login` `{ email, password, rememberMe }` → per-IP and per-email rate limits, CSRF check.
2. Load the user by normalised email. **If not found, still run a bcrypt comparison against a dummy hash**, so response time doesn't reveal whether the account exists.
3. Wrong password or no such user → `401 "Incorrect email or password"`, always the same message.
4. Correct password → check status in this order: `blocked=1` → `403 ACCOUNT_DISABLED`; `locked_until > now` → `423 ACCOUNT_LOCKED`. An unverified email does not block sign-in (A2, decided 25 Dec 2026). These responses are only reached with a correct password, so they don't leak whether an account exists.
5. Success: create a refresh-token family (§4), set the cookies, and return `{ accessToken, expiresIn, user: { id, fullName, email, role, accountType } }`.
6. The frontend redirects to the page that sent you to login (only internal paths are accepted), or to `/dashboard`.

### 3.3 Forgot / reset password

1. `POST /api/auth/forgot-password` `{ email }`. If **no email provider is configured**, the endpoint returns `503 "Password reset by email is not available yet"`, and the page shows the same message. **Nothing claims an email was sent.**
2. With a provider: always `200 "If an account exists for that email, we've sent a reset link."` For a real, unblocked account, generate a 32-byte random token, store its SHA-256 in table B with a 30-minute expiry, invalidate that user's older unused reset tokens, and email `https://<site>/reset-password?token=…`. The token is never logged.
3. `POST /api/auth/reset-password` `{ token, password, confirmPassword }`: hash the token and look it up where it is unused and not expired. Then, in one transaction: update `password_hash` and `updated_at`, set `used_at`, and **revoke all of the user's refresh tokens**. Access tokens stop working on their next request (§4.3).
4. The reset page checks the token up front (`POST /api/auth/reset-password/validate`) so an expired link shows a clear "Link expired, request a new one" state.

---

## 4. Token lifecycle

| | Access token | Refresh token |
|---|---|---|
| Format | JWT, HS256, signed with `JWT_ACCESS_SECRET` (≥ 32 random bytes, in `.env` only) | 32 random bytes, base64url; opaque |
| Lifetime | **10 minutes** | **7 days** sliding; with Remember Me **30 days**. Absolute family limit: 30 days |
| Where it lives | **React memory only** (lost on reload, which is fine) | `ah_rt` cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`. With Remember Me it has `Max-Age`; without it, it's a session cookie that ends when the browser closes |
| Server copy | none | SHA-256 hash in table A |
| Claims | `sub` (user id), `role`, `iat`, `exp`, `jti`, `iss`, `aud`, `pv` (password fingerprint, §4.3) | — |

Nothing goes in `localStorage` or `sessionStorage`.

### 4.1 Refresh with rotation and reuse detection

`POST /api/auth/refresh` (cookie + CSRF header):

1. Hash the cookie value and look up the row.
2. **Not found** → 401, clear the cookies.
3. **Already used or revoked** → this is **token reuse**, meaning a stolen token. Revoke the **whole family** (`revoked_reason='reuse_detected'`) and return 401. The real user and the thief are both signed out.
4. Expired, or past the family limit → 401.
5. The user is blocked, locked or missing → revoke the family, 401.
6. Otherwise, in one transaction: set `used_at` on the old row, insert a new row in the same family, set the new cookie, and return a new access token.
7. **Concurrent tabs:** the frontend runs only one refresh at a time and shares the result. A 10-second grace window for the token just replaced avoids false reuse alarms when two requests race.

### 4.2 Logout

- `POST /api/auth/logout`: revoke the current family and clear both cookies. It returns 204 even if the token is already gone.
- `POST /api/auth/logout-all`: revoke every family for the user, signing out all devices. Requires an access token.

### 4.3 Expiry and immediate invalidation

`requireAuth` checks the JWT signature, `exp`, `iss` and `aud`, **then loads the user by primary key on every request**, a single indexed lookup. It rejects the request if the user is missing, `blocked`, or locked, or if `pv` (the first 16 hex characters of SHA-256 of the stored `password_hash`) no longer matches.
Result: a password change, including one made in the **other app**, and blocking a user both take effect at once, without waiting 10 minutes. The role always comes from the database, never from the token or the frontend.

---

## 5. Authorization (RBAC)

### 5.1 Roles that actually exist

| Source | Values |
|---|---|
| `users.role` | `USER`, `ADMIN` |
| `users.account_type` (+ `plan_expiry_date`) | `FREE`, `PREMIUM`. This is an entitlement, not a role |

### 5.2 Proposed permissions: only what this project requires today

| Permission | Guest | USER | ADMIN |
|---|:-:|:-:|:-:|
| Browse auctions, details, public notices | ✅ | ✅ | ✅ |
| `profile:read:self`, `profile:update:self` | — | ✅ | ✅ |
| `password:change:self`, `sessions:manage:self` | — | ✅ | ✅ |
| `saved:read:self`, `saved:write:self` | — | ✅ | ✅ |
| Anything about **other** users, auctions management, payments | — | — | **— (none yet)** |

**ADMIN gets no extra powers in AuctionHub.** The 7 existing admins are the other app's administrators, and the requirements define no AuctionHub admin features. An admin area can be added later, with your approval.
**PREMIUM:** no premium-only features have been defined, so premium is shown on the profile only (plan and expiry). This ties into decision D4 in `db-schema-report.md`.

### 5.3 Enforcement

- **Server (the real guard):** `requireAuth` on every `/api/me/*` route; `requirePermission('saved:write:self')` and similar on each route. "Self" routes never take a user id from the URL or body; the id always comes from the verified token and the database lookup. A user can't name another user's id at all.
- **Frontend (comfort only):** `ProtectedRoute` (signed in), `RequireRole` (for future admin pages). These redirect to `/login?next=…` or `/unauthorized`. The server decides regardless.

---

## 6. Security plan

### 6.1 Passwords

- bcrypt, **cost 12**, `$2a$` format, for compatibility with the other app's Spring encoder. `$2a$` and `$2b$` produce identical results for passwords within bcrypt's 72-byte limit.
- Policy: **8–72 bytes**; must contain a letter and a number; must not be the email or name; checked against a list of the 10,000 most common passwords. The 72-byte cap avoids bcrypt silently ignoring anything after byte 72.
- The strength meter on the frontend is guidance only; the server enforces the policy.

### 6.2 Request protection

| Area | Measure |
|---|---|
| CSRF | The access token is sent as an `Authorization` header, so normal API calls can't be forged from another site. The routes that rely on a cookie (`/auth/refresh`, `/auth/logout`, plus `/auth/login` and `/auth/register` against login CSRF) need **`SameSite=Strict` + double-submit token** (`ah_csrf` cookie must equal the `X-CSRF-Token` header) **+ an `Origin` check** against `CORS_ORIGIN` |
| CORS | Only the configured origins; `credentials: true`; no wildcard |
| Headers | `helmet` (already installed) with HSTS in production, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` on the reset page so the token isn't leaked |
| Input | zod on every body and query; unknown keys rejected; JSON body capped at 10 KB |
| SQL | Parameterised only; repositories use explicit column lists |
| Output | Users are mapped through a whitelist. `password_hash`, tokens, lockout fields and `copy_count` are never returned |
| Errors | Generic auth messages; stack traces only in development; a consistent `{ success:false, message, code, details? }` |
| Logging | Request logs record method, path, status and duration. Bodies, `Authorization` and `Cookie` headers are **never logged**; emails are masked (`d***@g***.com`) |

### 6.3 Rate limiting and brute force

| Endpoint | Limit |
|---|---|
| `POST /auth/login` | 10/15 min per IP **and** 5/15 min per email. Past that, `429` with `Retry-After` |
| `POST /auth/register` | 5/hour per IP |
| `POST /auth/forgot-password` | 3/hour per email, 10/hour per IP |
| `POST /auth/refresh` | 60/15 min per IP |

These counters live in memory, which is fine for a single server; a shared store such as Redis is needed if the API ever runs on several servers. **We don't write the other app's `failed_attempt` / `lock_time` columns**, because their meaning (limit, duration) is unknown and a wrong value could lock users out of the other app. We do **honour** `blocked` and `locked_until` when reading. Decision A4.

### 6.4 Cookies

`ah_rt`: `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`. Browsers allow `Secure` cookies on `http://localhost`, so development needs no exception. In production behind HTTPS, `trust proxy` is set correctly.

---

## 7. Dashboard (Phase 6)

| Section | Data |
|---|---|
| Profile | `full_name`, `email`, `phone_number`, `role`, `account_type`, `plan_expiry_date`, `created_at` |
| Edit profile | `full_name`, and optionally `phone_number` (with the duplicate check). *(25 Dec 2026: phone is optional; when omitted or blank, `phone_number` is not written at all, so the stored value is kept. It can't be cleared here.)* **Email change is not offered**: the other app links accounts by email and the change would need verification by email |
| Saved auctions | `user_saved_auctions ⨝ auctions` for the signed-in user (real data: 5 saved rows across 2 users). Save/remove from the listing and detail pages. Needs the auctions API from `db-schema-report.md` (still waiting on your decisions D1–D7) |
| Recently viewed | **Kept in the browser** (`localStorage`, auction ids only, last 20). It isn't sensitive and needs no database table. Not synced across devices |
| Settings | Change password (current password required; other sessions are revoked); active sessions list and "sign out everywhere" (from table A) |
| Logout | `POST /auth/logout` |

---

## 8. API endpoints

All responses use the existing envelope: `{ success, data, meta? }` / `{ success:false, message, code, details? }`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/auth/csrf` | — | Sets `ah_csrf` and returns the token |
| GET | `/api/auth/status` | — | Which account features are switched on |
| POST | `/api/auth/register` | CSRF | Create an account: `{ fullName, email, password, confirmPassword }` → 201 `nextStep: "LOGIN"` |
| POST | `/api/auth/login` | CSRF | Sign in; sets `ah_rt`, returns the access token and user |
| POST | `/api/auth/refresh` | cookie + CSRF | Rotate; new access token |
| POST | `/api/auth/logout` | cookie + CSRF | Revoke the current session |
| POST | `/api/auth/logout-all` | Bearer + CSRF | Revoke all sessions |
| GET | `/api/auth/me` | Bearer | Current user (safe fields) |
| POST | `/api/auth/forgot-password` | CSRF | Request a reset link (503 if no email provider) |
| POST | `/api/auth/reset-password/validate` | CSRF | Check a reset token |
| POST | `/api/auth/reset-password` | CSRF | Set a new password, revoke sessions |
| GET / PATCH | `/api/me/profile` | Bearer | Read / update own name and phone |
| POST | `/api/me/password` | Bearer + CSRF | Change password (current one required) |
| GET | `/api/me/sessions` · DELETE `/api/me/sessions/:id` | Bearer | List / revoke own sessions |
| GET | `/api/me/saved-auctions?page&limit` | Bearer | Saved list |
| PUT / DELETE | `/api/me/saved-auctions/:auctionId` | Bearer | Save / unsave (idempotent) |

**Status codes:** `400` validation · `401` not signed in / bad credentials / expired token (code `TOKEN_EXPIRED` makes the frontend refresh) · `403` forbidden or disabled · `404` · `409` duplicate · `423` locked · `429` rate limited · `503` database or email provider unavailable.

---

## 9. Frontend

- **Pages:** `Register`, `Login`, `ForgotPassword`, `ResetPassword`, `Dashboard` (overview, saved, recently viewed), `Profile`, `Settings`, `Unauthorized`. All use the existing `AuthLayout` / `DashboardLayout` and UI kit.
- **Reusable form parts:** `FormField`, `PasswordInput` (show/hide toggle), `PasswordStrengthMeter`, `Checkbox`, `FormAlert`, plus a small `useForm` hook with field-level errors that also shows errors returned by the server.
- **`AuthContext`:** holds `user`, `status` (`loading`/`authenticated`/`guest`) and the access token in memory. On app start it silently calls `/auth/refresh` to restore the session.
- **`api.js`:** adds the Bearer token and `X-CSRF-Token`; on `401 TOKEN_EXPIRED` it refreshes once and retries; if the refresh fails it goes back to guest. The existing dev shortcut `VITE_DEV_OPEN_DASHBOARD` is **removed**, so protected pages can't be opened by a flag.

---

## 10. Testing

Tests run with `node:test` + `supertest` against **in-memory repositories**, so **no test ever writes to the shared database**. Repository SQL is checked separately with read-only queries.

| Area | Cases |
|---|---|
| Registration | Valid; duplicate email (any case or spacing); duplicate phone; weak, 7- and 73-byte passwords; mismatched confirmation; terms not ticked; extra fields; very long inputs; script tags in the name; rate limit |
| Login | Valid; wrong password; unknown email (same message, similar timing); blocked; locked; unverified (per A2); rate limit per IP and per email; Remember Me cookie attributes |
| Tokens | Expired access → refresh; tampered JWT; wrong `aud`/`iss`; refresh rotation; **reuse of an old refresh token revokes the family**; expired refresh; family absolute limit; logout invalidates; logout-all; a password change invalidates existing access tokens |
| CSRF | Missing or mismatched header → 403; wrong `Origin` → 403 |
| RBAC | Guest on `/me/*` → 401; a user can't affect another user's saved items; role taken from the database, not the token; ADMIN gets nothing extra |
| Reset | Valid; expired; already used; a new token makes older ones invalid; sessions revoked; 503 with no provider |
| Safety | Responses never contain `password_hash` or tokens; log output contains no passwords, tokens or cookies |

---

## 11. Decisions needed before implementing

| # | Decision | Recommendation |
|---|---|---|
| **A1** | Approve the **new tables** in §1.4 (A required, B recommended, C optional) and how they're applied (a reviewed SQL file run once) | Approve A + B. C only if you need a consent record |
| **A2** *(decided 25 Dec 2026: sign in straight away; no email verification)* | New AuctionHub users: sign in straight away, or **verify their email first**? There's no email provider, so verification isn't possible yet. The other app may also refuse users with `is_email_verified=0` | Allow sign-in now and show a "verify your email" banner; require verification once email is configured |
| **A3** | Email provider for password reset and verification (SMTP, SES, SendGrid, Resend…)? | Until one exists, password reset shows "not available yet" |
| **A4** | Share lockout with the other app by writing `failed_attempt`/`lock_time`? | No. Use our own limits; only read `blocked`/`locked_until` |
| **A5** | Create the least-privilege MySQL user in §1.2 and change the `hado` password | Strongly recommended before any write is enabled |
| **A6** | Confirm that a shared account (one login for both apps) is intended | It's unavoidable with a shared `users` table |
| **A7** | ADMIN has no extra powers in AuctionHub for now | Yes |
| — | Auctions API decisions **D1–D7** in `db-schema-report.md` | Needed before saved auctions can show real listings |

## 12. Implementation order after approval

1. Security foundation: env secrets, cookie/CORS/helmet config, validation, rate limits, log redaction, test harness.
2. Migration file → you run or approve it → read-only check that it was applied.
3. Registration (backend + page + tests).
4. Login, tokens, refresh, logout (backend + AuthContext + tests).
5. RBAC middleware and route guards + Unauthorized page.
6. Forgot/reset (enabled when A3 is answered).
7. Dashboard, profile, settings, saved auctions (after the auctions API).

Each step ends with tests passing and a short summary before the next one starts.
