# Madras Auction (auctions2.0): CI and deployment

Workflow: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml). Server-side scripts: [`remote-backend.sh`](remote-backend.sh) and [`remote-frontend.sh`](remote-frontend.sh). The workflow pipes these scripts over SSH; they are not stored on the server.

This repository is public. In this guide, `<APP_ROOT>` is the application folder on the server, `<WEB_ROOT>` the folder the web server publishes, and `<deploy-user>` the server account used for deploys. Keep real addresses, account names and passwords out of the repository.

## When it deploys

| Event | What runs |
|---|---|
| Push to a feature branch | Nothing |
| Pull request to `main` | Tests and builds only. The server is never contacted. |
| Push or merge to `main` | Tests and builds. It deploys **only if** the repository variable `DEPLOY_ENABLED` is `true` and every test passed. |
| Manual run on `main`, `dry_run` on (**the default**) | Tests, then the server checks. Nothing on the server changes. |
| Manual run on `main`, `dry_run` off | Deploys **only if** `DEPLOY_ENABLED` is `true`. Otherwise it stops after the tests. |
| Manual run on any other branch | Tests and builds only |

- `DEPLOY_ENABLED` must be a **repository variable**, not an environment variable: the decision is made before environment settings load. Unset means off.
- `DEPLOY_PAUSED` set to `true` is an extra stop. It blocks deploys and dry runs even when `DEPLOY_ENABLED` is `true`.

## What a deploy does

Only the parts whose runtime files differ from what the server runs are deployed. Changes to docs, tests or migrations deploy nothing.

**Backend.** The PM2 process `auctions2.0` runs directly from `<APP_ROOT>/backend`, on port 5001. There is no `releases/` folder and no `current` link.

1. The package holds `src`, `scripts`, `package.json` and `package-lock.json` only: no tests, docs, migrations or `.env`.
2. The script finds the PM2 process and refuses to go on if it is missing, runs from another folder, or uses another port.
3. The package is checked and its dependencies are installed in a staging folder. The running site isn't touched yet.
4. `src`, `scripts`, `package*.json` and `node_modules` are swapped into the backend folder. The previous ones go to `<APP_ROOT>/backups/backend-<id>/` (the last 3 are kept). **`.env` and every other file in the folder are never touched.**
5. Only that PM2 process is restarted, by its exact id, keeping its own environment.
6. If it doesn't come up healthy, the previous files are put back, the process is restarted again, and the run fails. A healthy process whose database is down counts as deployed; the final check then fails the run.

**Frontend.** The build is checked on the server, the web root is backed up to `<APP_ROOT>/frontend-backups/` (the last 5 are kept), and the new files are copied in with `index.html` last. Nothing in the web root is deleted, and `.htaccess` and `.well-known/` are never written.

**Afterwards** the workflow checks the API on the server, that each deployed part reports this commit, and that the public site, its files and its listings load.

**It never:**
- uses `sudo`;
- runs SQL or migrations, or creates database accounts or grants;
- creates, edits or ships a `.env`, or changes an approval switch;
- creates, renames or deletes a PM2 process, restarts any other one, or runs `pm2 save`;
- touches the web server's configuration, SSL, DNS or other sites.

## Secrets and variables

Set these under Settings → Secrets and variables → Actions.

| Secret | Value |
|---|---|
| `SSH_HOST` | Server address for SSH |
| `SSH_PORT` | SSH port (empty = 22) |
| `SSH_USER` | `<deploy-user>` |
| `SSH_PRIVATE_KEY` | Private key of a **dedicated** deploy key pair |
| `SSH_KNOWN_HOSTS` | The server's host key line(s). Required: an unknown host key is never trusted. |

| Repository variable | Value |
|---|---|
| `DEPLOY_ENABLED` | `true` allows real deploys. Unset or anything else = off |
| `DEPLOY_PAUSED` | Optional. `true` blocks all deploys and dry runs |
| `PUBLIC_URL` | Optional. The public site checked after a deploy |
| `VITE_API_BASE_URL` | Optional, default `/api` |
| `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`, `VITE_BUSINESS_ADDRESS` | Optional public contact details. Leave unset to hide them. Changing them needs a manual run with `target=frontend`. |

Optional: under Settings → Environments → `production`, add *Required reviewers* so each deploy job waits for a click.

## One-time setup

1. **Deploy key**, on your own computer:
   ```bash
   ssh-keygen -t ed25519 -N "" -C "github-actions-auctions2.0" -f auctions2_deploy
   # auctions2_deploy      -> secret SSH_PRIVATE_KEY (whole file), then delete the local copy
   # auctions2_deploy.pub  -> add to <deploy-user>'s authorized_keys on the server
   ssh-keyscan -p <port> <host>     # output -> secret SSH_KNOWN_HOSTS
   ```
   Compare the scanned key's fingerprint with the one the server reports locally (`ssh-keygen -lf` on its host key file).
2. **Look at the server, read-only**, as `<deploy-user>`:
   ```bash
   node -v; npm -v; pm2 -v     # Node 22.9 or newer
   pm2 describe auctions2.0 | grep -E 'status|script path|exec cwd'   # don't paste the full output anywhere: it can include secrets
   grep -E '^(PORT|NODE_ENV)=' <APP_ROOT>/backend/.env                # expect PORT=5001 and NODE_ENV=production
   test -w <APP_ROOT> && test -w <WEB_ROOT> && echo writable
   ```
   If a folder isn't writable, a server administrator must fix its ownership once. That is not part of the workflow.
3. **Web server:** it must serve `<WEB_ROOT>`, fall back to `index.html` for app routes, and pass `/api` and `/uploads` to port 5001 on the same machine.

[`ecosystem.config.example.cjs`](ecosystem.config.example.cjs) shows the PM2 settings for reference. Don't recreate the existing process for a deploy.

## Before the first deploy

1. Open a pull request. Only the tests run.
2. After merging with `DEPLOY_ENABLED` unset, start a manual run on `main` with `target=both` and leave `dry_run` on. Fix whatever it reports, and repeat until it is green.
3. Take a backup and get the owner's approval. Then set `DEPLOY_ENABLED` to `true`. **From then on, every merge to `main` that changes runtime files deploys**, until you unset it.

Production database activation is a separate, manually approved procedure: see [production-database-activation.md](../backend/docs/production-database-activation.md).

## Rollback

- **Backend:** puts back the previous version and restarts the same PM2 process. Run it from a checkout of this repository. With `health` instead of `rollback` it is a read-only check.
  ```bash
  ssh <deploy-user>@<host> -p <port> "APP_ROOT=<APP_ROOT> PM2_APP_NAME=auctions2.0 BACKEND_PORT=5001 bash -s -- rollback" < deploy/remote-backend.sh
  ```
- **Frontend:** restore a backup on the server:
  ```bash
  tar -xzf <APP_ROOT>/frontend-backups/before-<id>.tar.gz -C <WEB_ROOT>
  ```

After a rollback, unset `DEPLOY_ENABLED` or revert the faulty commit first; otherwise the next run can deploy the same code again.
