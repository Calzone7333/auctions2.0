# AuctionHub: Bank Property Auction Platform

A modern, responsive web platform for browsing bank property e-auctions (SARFAESI / NPA listings) with reserve prices, EMD details and auction dates.

The project is split into a React frontend and a Node.js/Express REST API. The API reads from an **existing MySQL database** that is reached through an SSH tunnel.

> **Status:** initial architecture. Layouts, routing, the design system and reusable components are in place. Pages are built module by module (see [Development workflow](#development-workflow)).

---

## Technology stack

| Layer    | Technology |
|----------|------------|
| Frontend | React 19, Vite, Tailwind CSS v4, React Router DOM, Axios, Lucide React, JavaScript |
| Backend  | Node.js, Express 5, mysql2 (connection pool, parameterised queries), Helmet, CORS |
| Database | Existing MySQL database, accessed through an SSH tunnel |

**Requirements:** Node.js 20.6 or newer (developed on Node 26) and npm 10 or newer, an OpenSSH client, and access to the database server.

---

## Folder structure

```
auction-website/
├── README.md
├── .gitignore                    # keeps .env, node_modules and dist out of git
├── backend/                      # Express REST API
│   ├── .env.example              # template for backend/.env
│   ├── package.json              # scripts: dev, start, db:inspect
│   ├── scripts/
│   │   └── inspect-db.js         # read-only schema report
│   └── src/
│       ├── server.js             # starts the HTTP server, graceful shutdown
│       ├── app.js                # middleware, /api router, error handling
│       ├── config/
│       │   ├── env.js            # reads and validates environment variables
│       │   └── db.js             # mysql2 pool + query helper
│       ├── routes/               # one router per module, mounted in routes/index.js
│       ├── controllers/          # request/response handling
│       ├── services/             # database logic for each module
│       ├── middleware/           # notFound, errorHandler
│       └── utils/                # ApiError, asyncHandler, response helpers
└── frontend/                     # React + Vite app
    ├── .env.example              # public settings only (no secrets)
    ├── index.html
    ├── vite.config.js            # sends /api requests to the backend in development
    ├── public/
    └── src/
        ├── main.jsx, App.jsx
        ├── index.css             # Tailwind + design tokens (colours, fonts, shadows)
        ├── routes/               # AppRoutes (lazy-loaded pages), ProtectedRoute
        ├── components/
        │   ├── ui/               # Button, Input, Select, Badge, Card, Skeleton, Spinner, EmptyState…
        │   ├── layout/           # Header, Footer, MainLayout, AuthLayout, DashboardLayout, PageHero
        │   └── auction/          # AuctionCard, AuctionGrid, SearchBar, skeletons
        ├── pages/                # one file per route
        ├── services/             # Axios instance + API service modules
        ├── context/              # AuthContext
        ├── hooks/                # useAsync, useDocumentTitle
        ├── config/site.js        # brand name, contact details, menu links, route paths
        ├── data/                 # static lists (categories, budgets, demo cards)
        └── utils/format.js       # ₹ Lakh/Crore and date formatting
```

---

## Installation

```bash
cd backend
npm install

cd ../frontend
npm install
```

---

## Environment variables

### Backend: `backend/.env`

Copy the template and fill in **every** `DB_` value:

```bash
cd backend
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

| Variable | Required | Description |
|----------|----------|-------------|
| `NODE_ENV` | no | `development` (default) or `production`. Production hides internal error messages. |
| `PORT` | no | API port. Default `5000`. The frontend's dev proxy expects `5000`. |
| `CORS_ORIGIN` | no | Allowed browser origin(s), comma-separated. Default `http://localhost:5173`. |
| `DB_HOST` | **yes** | MySQL host *as the backend sees it*. With a tunnel this is the local end, normally `127.0.0.1`. |
| `DB_PORT` | **yes** | MySQL port *as the backend sees it*. With a tunnel this is the **local** port of the `ssh -L` command. |
| `DB_NAME` | **yes** | Name of the existing database schema. |
| `DB_USER` | **yes** | MySQL username. A read-only user is strongly recommended. |
| `DB_PASSWORD` | **yes** | MySQL password. |
| `DB_CONNECTION_LIMIT` | no | Pool size. Default `10`. |

None of the database settings have defaults. If any are missing, the backend reports *which variable names* are missing and never shows their values.

### Frontend: `frontend/.env` (optional)

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_BASE_URL` | `/api` | API base URL. In development `/api` goes through Vite to the backend. |
| `VITE_DEV_OPEN_DASHBOARD` | unset | Set to `true` to preview the dashboard before login is built. |

> **Security:** every `VITE_` variable is bundled into the public JavaScript. Database credentials and other secrets belong **only** in `backend/.env`, which git ignores.

---

## MySQL SSH tunnel setup

The database is not exposed to the internet. The backend reaches it through an SSH **local port forward**: a port on your machine is forwarded through the SSH server to MySQL.

```
backend ──► 127.0.0.1:<LOCAL_PORT> ══ SSH ══► <SSH_HOST> ──► <MYSQL_HOST>:<MYSQL_PORT>
             (your machine)                     (server)       (as seen from the server)
```

Open the tunnel in its own terminal and leave it running while you develop:

```bash
ssh -N -L <LOCAL_PORT>:<MYSQL_HOST>:<MYSQL_PORT> -p <SSH_PORT> <SSH_USER>@<SSH_HOST>
```

| Placeholder | Meaning |
|-------------|---------|
| `<LOCAL_PORT>` | Any free port on your machine. Use something other than `3306` if MySQL also runs locally. |
| `<MYSQL_HOST>` | MySQL's address **from the SSH server's point of view**. Often `127.0.0.1` if MySQL runs on the same server. |
| `<MYSQL_PORT>` | MySQL's port on that host. |
| `<SSH_PORT>`, `<SSH_USER>`, `<SSH_HOST>` | Your SSH login details. |

- `-N` opens only the tunnel, without a remote shell.
- If you use an SSH config entry (`~/.ssh/config`), you can write `ssh -N -L <LOCAL_PORT>:<MYSQL_HOST>:<MYSQL_PORT> <host-alias>` instead.
- SSH asks for your password or key passphrase here, in your terminal. It is never stored in the project.
- **Windows:** the built-in OpenSSH client (`ssh.exe`) works in PowerShell. Keep that window open.

Then set `backend/.env` to point at the local end of the tunnel:

```dotenv
DB_HOST=127.0.0.1
DB_PORT=<LOCAL_PORT>
DB_NAME=<database name>
DB_USER=<mysql user>
DB_PASSWORD=<mysql password>
```

**Check that the tunnel is listening** (from a second terminal):

```powershell
# Windows PowerShell
Test-NetConnection 127.0.0.1 -Port <LOCAL_PORT>
```
```bash
# macOS / Linux / Git Bash
nc -zv 127.0.0.1 <LOCAL_PORT>
```

---

## Database connection

### Database safety rules

- The existing database is **never** created, migrated, seeded or altered by this project.
- Development uses read queries only. Every query goes through `query()` in `src/config/db.js` and uses placeholders for its values. Values are never pasted into SQL strings.
- **Best practice:** connect with a dedicated read-only MySQL user. A DBA can create one with:
  ```sql
  CREATE USER 'auction_ro'@'<host>' IDENTIFIED BY '<strong password>';
  GRANT SELECT, SHOW VIEW ON <database>.* TO 'auction_ro'@'<host>';
  ```

### Schema inspection (read-only)

With the tunnel open and `backend/.env` filled in:

```bash
cd backend
npm run db:inspect
```

This writes `backend/db-schema-report.md`, which git ignores and which contains the tables, approximate row counts, foreign keys and `CREATE TABLE` definitions. The script:

- runs inside `START TRANSACTION READ ONLY`, so MySQL rejects any write;
- reads only `information_schema` and `SHOW CREATE TABLE` (structure, not data rows);
- finishes with `ROLLBACK`, so nothing is created or changed;
- prints the connection target as `user@host:port/database` and never prints the password.

---

## Running the app

Use three terminals:

```bash
# 1. SSH tunnel (see above): ONLY for production tools such as db:inspect. Local development does not use it.
ssh -N -L <LOCAL_PORT>:<MYSQL_HOST>:<MYSQL_PORT> -p <SSH_PORT> <SSH_USER>@<SSH_HOST>

# 2. Backend: http://localhost:5000/api
cd backend
npm run dev          # LOCAL only: loads .env.localcopy and refuses any non-local database (scripts/assert-local-db.mjs)
                     # production (server only): npm start

# 3. Frontend: http://localhost:5173
cd frontend
npm run dev
```

Locally, `npm run dev` loads `backend/.env.localcopy` (the sanitized local database on 127.0.0.1:33306) and first runs `scripts/assert-local-db.mjs`, which refuses to start if any database setting points at production, a tunnel port or a privileged account. `backend/.env` is for the production server only (`npm start`); never use it for local development. In development the frontend calls `/api/...`, and Vite sends those requests to `http://localhost:5000`.

**Production build of the frontend:**

```bash
cd frontend
npm run build        # output in frontend/dist
npm run preview      # serve the build locally
```

---

## API health check

```bash
curl http://localhost:5000/api/health
```

Healthy response:

```json
{ "success": true, "data": { "status": "ok", "database": "up", "time": "2026-12-24T08:00:00.000Z" } }
```

| `database` value | Meaning |
|------------------|---------|
| `up` | The backend reached MySQL. |
| `down: Missing database environment variables: …` | `backend/.env` is missing or incomplete. |
| `down: ECONNREFUSED` | Nothing is listening on `DB_HOST:DB_PORT`. The tunnel is probably not running. |
| `down: ER_ACCESS_DENIED_ERROR` | Wrong MySQL username or password. |
| `down: ER_BAD_DB_ERROR` | `DB_NAME` does not exist. |

The API stays up even when the database is down, so `/api/health` always answers. Unknown routes return `404` with `{ "success": false, "message": "Route not found: …" }`.

---

## Development workflow

The application is built **one module at a time**. Each module follows these steps:

1. **Confirm the data.** Map the module to tables in `db-schema-report.md`.
2. **Backend.** Add `services/<module>.service.js` (SQL), `controllers/<module>.controller.js` and `routes/<module>.routes.js`, then mount the router in `routes/index.js`.
3. **Frontend.** Add a service in `src/services/`, then build the page in `src/pages/` from the components in `src/components/`.
4. **Check it.** Test loading, empty and error states, and layouts on mobile, tablet and desktop.

### Module roadmap

| # | Module | Data source (to be confirmed) |
|---|--------|-------------------------------|
| 0 | Architecture, design system, layouts, routing | done |
| 1 | Database schema analysis | `npm run db:inspect` |
| 2 | Auction Listings + Search & Filters, Upcoming Auctions | `auctions`, `auction_images` |
| 3 | Property Details | `auctions`, `auction_images`, `auction_notices` |
| 4 | Home (live data, stats) | `auctions` |
| 5 | Login & Registration | `users` |
| 6 | User Dashboard (saved auctions) | `user_saved_auctions` |
| 7 | About, Contact, Auction Results | static / to be confirmed |

### Conventions

- **Responses:** `{ success: true, data, meta? }` on success, `{ success: false, message }` on error.
- **Errors:** throw `ApiError` from `utils/ApiError.js` and wrap async handlers in `asyncHandler`.
- **Styling:** Tailwind utility classes plus the design tokens in `frontend/src/index.css` (`brand-*`, `accent-*`, `success-*`, `warning-*`, `danger-*`). Use these tokens rather than raw hex colours.
- **Imports:** the `@/` alias points to `frontend/src/`.
- **Brand:** the name, contact details and menu links all live in `frontend/src/config/site.js`. *AuctionHub* is a placeholder name.

---

## API status (24 Dec 2026)

### Public auctions (read-only, live)
`GET /api/auctions` accepts `page, limit, q, status (upcoming|live|past|tbc|all), category, city, bank, minPrice, maxPrice, from, to, possession, sort (relevance|date_asc|date_desc|price_asc|price_desc|newest), hasImage`. With `status=all` the default sort is `relevance`: upcoming auctions first, soonest first, then the most recent past ones. Also: `/featured`, `/stats`, `/filters` and `/:id`.

**Media:** `MEDIA_BASE_URL=https://www.madrasauction.com` serves the database's `/uploads/...` files (checked 24 Dec 2026: real files return 200, missing ones 404). Some files are missing, and the 8 absolute `chennaibankauction.com` URLs return 404, so the frontend must fall back to a placeholder when an image fails to load. None of the upcoming auctions currently has an image.

**Bank contact details** are withheld (`bankContactWithheld: true`) unless `SHOW_BANK_CONTACT_DETAILS=true`. This is decision D4, still open.

**Login-gated details.** `GET /api/auctions/:id` stays public. `GET /api/auctions/:id/full` always needs a Bearer access token, answers with `Cache-Control: private, no-store`, and allows 300 requests per user per 15 minutes. The gate is controlled by `DETAILS_LOGIN_GATE` (default `false`):
- While the gate is off, the public route returns the full object with `access: "full"`. This is how it runs today.
- The gate turns on only when `DETAILS_LOGIN_GATE=true` **and** every sign-in prerequisite passes. Then signed-out callers get a preview: card fields, reserve price, EMD, the main photo, a summary of up to 240 characters, `galleryCount`, `documentCount`, and `locked[]`, which lists only the fields that have hidden content. The locked fields are omitted from the response.
- Photo and PDF files stay public on the media host; the gate only withholds their URLs.

### Accounts (built, switched off)
`GET /api/auth/status` reports which features are enabled. The `/api/auth/*` routes are `csrf, status, register, login, refresh, logout, forgot-password, reset-password/validate, reset-password`. The `/api/me/*` routes are `profile` (GET/PATCH), `password`, `sessions`, `sessions/revoke-all` and `saved-auctions[/ids|/:auctionId]`; `kyc` always answers 503 `KYC_UNAVAILABLE`.

**Registration is email-free** (25 Dec 2026): `POST /api/auth/register` takes exactly `{ fullName, email, password, confirmPassword }`, rejects any other field, and returns `201 { nextStep: "LOGIN", email }`. There is no mobile number, terms checkbox, OTP or email verification; new accounts are stored with `is_email_verified=0`, and the user then logs in.

Registration and sign-in return 503 (`REGISTRATION_UNAVAILABLE` / `AUTH_UNAVAILABLE`) until all of these are in place: `AUTH_SHARED_ACCOUNTS_APPROVED=true`, a restricted `AUTH_DB_USER` (never `hado`), migration 001 applied (two tables), and a `JWT_ACCESS_SECRET` of at least 32 bytes. Only password reset needs AWS SES (see `backend/docs/dba-requirements.md`). Tests use in-memory repositories only. Neither is production-ready until those prerequisites exist and an approved end-to-end test passes.
