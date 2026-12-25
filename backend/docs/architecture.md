# AuctionHub backend: structure and module pattern

Updated 25 Dec 2026. This explains where code goes, so new features (KYC, bidding, payments, admin)
can be added the same way without reshaping what already works. **In the "Future modules" section only the
read-only Admin module is implemented, and its access is switched off.**

## Layers

| Folder | Holds | Rule |
|---|---|---|
| `src/routes/` | Express routers: URL → middleware chain → controller | No SQL, no business rules |
| `src/controllers/` | Read `req.valid`, call a service, send the response | Use `ok` / `created` / `noContent` from `utils/response.js` |
| `src/services/` | Business rules | No `req` / `res`; throw `ApiError` for expected failures |
| `src/validation/` (and `*.schemas.js`) | zod schemas | `z.strictObject`: unknown fields are rejected |
| `src/middleware/` | Cross-cutting middleware | See below |
| `src/config/` | `env.js`, read-only DB pool, privilege guard | Read pool is `READ ONLY`; never write through it |
| `src/utils/` | `ApiError`, `asyncHandler`, `response`, `cache`, mappers | Pure helpers |
| `src/auth/`, `src/contact/` | Feature modules (routes, service, repository and schemas together) | Feature folders are the pattern for new modules |

## Shared building blocks (use these, don't re-create them)

| Need | Use |
|---|---|
| Success response | `ok(res, data, meta?)`, `created(res, data)`, `noContent(res)` (`utils/response.js`) |
| Expected error | `throw ApiError.badRequest / unauthorized / forbidden / notFound / conflict / tooMany / unavailable` |
| Error output | `middleware/errorHandler.js`: one shape `{ success:false, code, message, details? }`; DB-down → 503 `DATABASE_UNAVAILABLE` |
| Validation | `validate(schema, 'body' \| 'query' \| 'params')` → `req.valid.*` |
| Rate limit | `createRateLimiter({ windowMs, limit, message, keyGenerator? })` → 429 `RATE_LIMITED` |
| No caching | `noStore` (auth, account, forms); `privateNoStore` (per-user data) from `middleware/cacheControl.js` |
| Signed-in user | `requireAuth(sessionService)` from `middleware/requireAuth.js` → `req.user` (reloaded from the DB) |
| CSRF | `requireCsrf(corsOrigins)` on every state-changing route that uses cookies |
| Admin sign-in | `requireAdminSession(adminAuthService)` from `middleware/requireAdminSession.js` → `req.admin` (from `auctionhub_admins`, never `users`); see [admin-auth.md](admin-auth.md) |
| Cached check | `memoizeTtl(fn, ttlMs)` for prerequisite checks; `cached(key, ttl, loader)` for keyed data |
| Async handler | `asyncHandler(fn)` so rejections reach the error handler |

## Feature-module recipe

```
src/<feature>/
  <feature>.routes.js      createXRouter(overrides = {})  ← every dependency injectable for tests
  <feature>.service.js     createXService({ repo, checkPrerequisites, ... })
  <feature>.repository.js  createXRepository(getPool)     ← parameterised SQL only
  <feature>.schemas.js     zod strict schemas
  prerequisites.js         (if the feature depends on approvals) → 503 <FEATURE>_UNAVAILABLE until met
tests/<feature>.*.test.js  in-memory repositories; no database connection
```

Mount it in `src/routes/index.js`. A feature that writes data gets its own restricted MySQL account
and stays at `503` until that account, its tables and the owner's approval exist.

## Future modules (prepared, not implemented)

| Module | Where it will live | Must exist first |
|---|---|---|
| KYC / identity documents | `src/kyc/`; `/api/me/kyc` already answers 503 `KYC_UNAVAILABLE` | Private object storage, authenticated access, retention policy, DBA-approved tables |
| Bidding | `src/bids/` | Legal and bank approval, tables, audit trail, concurrency design |
| Payments / subscriptions | `src/payments/` | Payment provider contract; the existing `payments` table belongs to the other app and stays read-only |
| Admin | **Implemented; access disabled pending approvals** (25 Dec 2026): `src/admin/`, guarded by `requireAdminSession` (accounts in `auctionhub_admins`, see [admin-auth.md](admin-auth.md)), `/api/admin`, frontend `/admin/*`. Read-only. `ADMIN_PANEL_APPROVED` and `ADMIN_USER_DIRECTORY_APPROVED` are both off by owner decision; shared `users` ADMIN rows get no access. Tested with mocks only. See [admin-panel.md](admin-panel.md) | Admin sign-in prerequisites ([admin-auth.md](admin-auth.md): `ADMIN_AUTH_APPROVED`, `ADMIN_DB_USER`, migration 002, `ADMIN_JWT_SECRET`, `ADMIN_TOTP_KEY`), then the first `SUPER_ADMIN` and `ADMIN_PANEL_APPROVED`; any admin write action needs separate approval |

No folders, routes or tables have been created for KYC, bidding or payments.
