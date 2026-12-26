# AuctionHub CI/CD (GitHub Actions → Ubuntu server)

Workflow: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml). Server-side scripts: [`remote-backend.sh`](remote-backend.sh) and [`remote-frontend.sh`](remote-frontend.sh). The workflow pipes these scripts over SSH; they are not stored on the server.

## What it does

| Event | What runs |
|---|---|
| Pull request to `main` | Frontend tests and build, backend tests. The server is never contacted. |
| Push to `main` | The same CI. Then, **only if the repository variable `DEPLOY_ENABLED` is `true`**, it deploys the parts whose runtime files differ from what the server runs. |
| Manual run (Actions → *CI and deploy* → *Run workflow*) | Choose `target` (changed / frontend / backend / both) and `dry_run`, which defaults to **on**. A dry run connects and runs every server check but changes nothing. It is allowed even while `DEPLOY_ENABLED` is off. |

Jobs: `frontend-ci` and `backend-ci` run in parallel. `plan` then reads the commits deployed on the server from `state/*.sha` (read-only). After that, `deploy-frontend` and `deploy-backend` run independently.

- **"Changed" is measured against the server, not the previous push.** A frontend-only change never restarts the backend. A skipped or failed run is caught up by the next one. Backend docs, tests and migrations are not runtime files, so changing only those deploys nothing.
- **Frontend:**
  1. The build is tested, built and packaged on GitHub. Nothing reaches the server unless the build succeeds.
  2. On the server, the package's checksum is verified and it is unpacked into `APP_ROOT/frontend-releases/<id>`. The script checks that `index.html` exists and every `/assets/...` file it references is present.
  3. `/var/www/auctions2.0` is backed up to `APP_ROOT/frontend-backups/` (the last 5 are kept).
  4. New files are copied in, and `index.html` is swapped last, atomically, so visitors never get a page that points to missing files.
  5. Nothing in the web root is deleted. Old hashed assets stay, which is harmless. `.htaccess` and `.well-known/` are never written.
- **Backend:**
  1. The package contains `src`, `scripts`, `package.json` and `package-lock.json` only. It has no tests, docs or migrations, and **no `.env`**: CI fails if one is found.
  2. On the server the package is installed as `APP_ROOT/releases/<id>` using `npm ci --omit=dev --ignore-scripts`. Its `.env` is a symlink to `APP_ROOT/shared/.env`, which the deploy never writes. The script then syntax-checks the code.
  3. The `current` symlink is switched atomically.
  4. **Only** the PM2 process whose name equals `PM2_APP_NAME` is restarted, by its exact PM2 id, never `all` or a namespace. It is restarted without `--update-env`.
  5. The deploy waits until that process is online and running from the new folder, and `http://127.0.0.1:5001/api/health` answers 200. It checks on the server itself, not through the public domain, because the SSH host and the domain may not share an IP.
  6. If the health check fails, the deploy switches back to the previous release, restarts, re-checks, and fails the job.
  7. The last 5 releases are kept.
- **Logs:**
  - The GitHub job log and step summary.
  - `APP_ROOT/logs/deploy.log` on the server.
  - The PM2 process environment, which contains secrets, is parsed on the server and never printed.

**It never:**
- uses `sudo`;
- runs SQL or migrations, or runs `provision-admin.js`;
- creates database users or grants;
- creates, edits or ships `.env`, or sets approval switches such as `AUTH_SHARED_ACCOUNTS_APPROVED` or `ADMIN_WRITES_APPROVED`, or `ADMIN_DEV_PREVIEW`;
- creates, deletes or restarts any other PM2 process;
- runs `pm2 save`;
- touches Apache, SSL, DNS or other sites;
- deploys outside `/home/prakash/apps/auctions2.0` and `/var/www/auctions2.0`.

Production database activation remains a separate, manually approved procedure: see `backend/docs/production-database-activation.md`.

## Secrets and variables

Set these under Settings → Secrets and variables → Actions.

**Repository secrets**

| Name | Value |
|---|---|
| `SSH_HOST` | Server address for SSH (not necessarily the domain's IP) |
| `SSH_PORT` | SSH port (empty = 22) |
| `SSH_USER` | `prakash` (or the deploy user) |
| `SSH_PRIVATE_KEY` | Private key of a **dedicated** deploy key pair (step 1) |
| `SSH_KNOWN_HOSTS` | The server's host key line(s) (step 1). Required: the workflow never trusts an unknown host key. |

**Repository variables** (not secret)

| Name | Value |
|---|---|
| `DEPLOY_ENABLED` | `true` to allow real deploys. Leave unset until the dry run passes. |
| `PM2_APP_NAME` | Exact name of the AuctionHub PM2 process (step 6), e.g. `auctionhub-api` |
| `VITE_API_BASE_URL` | Optional, default `/api` |
| `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`, `VITE_BUSINESS_ADDRESS` | Optional public contact details. Leave unset to hide them. Changing these needs a manual run with `target=frontend`. |

Optional: under Settings → Environments → `production`, add *Required reviewers* so each deploy waits for a click.

## Initial setup (one time, done by hand)

### 1. Deploy key, on your own computer

```bash
ssh-keygen -t ed25519 -N "" -C "github-actions-auctions2.0" -f auctions2_deploy
# auctions2_deploy      -> GitHub secret SSH_PRIVATE_KEY (whole file), then delete the local copy
# auctions2_deploy.pub  -> append to /home/prakash/.ssh/authorized_keys on the server
ssh-keyscan -p <SSH_PORT> <SSH_HOST>     # output -> GitHub secret SSH_KNOWN_HOSTS
```

Compare the scanned key's fingerprint, `ssh-keygen -lf <(ssh-keyscan -p <port> <host> 2>/dev/null)`, with what the server reports locally:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

### 2. Look at the server first, read-only (as `prakash`)

```bash
node -v; npm -v; pm2 -v            # node must be 22.9 or newer
pm2 ls                             # note the AuctionHub process name, if one exists
pm2 describe <name> | grep -E 'status|script path|exec cwd'   # don't paste the full output anywhere: it can include env values
ls -la /home/prakash/apps/auctions2.0 /var/www/auctions2.0
ss -ltnp | grep ':5001'            # is something already on 5001?
```

### 3. Work folders (as `prakash`, no sudo)

```bash
mkdir -p /home/prakash/apps/auctions2.0/{releases,shared,state,logs,incoming}
chmod 700 /home/prakash/apps/auctions2.0/shared /home/prakash/apps/auctions2.0/incoming
```

### 4. Production `.env`

Copy the existing file; don't move it.

```bash
cp -p <path-of-the-current-backend>/.env /home/prakash/apps/auctions2.0/shared/.env
chmod 600 /home/prakash/apps/auctions2.0/shared/.env
grep -E '^(PORT|NODE_ENV)=' /home/prakash/apps/auctions2.0/shared/.env   # expect PORT=5001 and NODE_ENV=production
```

The deploy only reads `PORT` and `NODE_ENV` from it, for a warning.

### 5. Web root write access

Run as `prakash`: `test -w /var/www/auctions2.0 && echo writable`.

If it isn't writable, a server admin must run **one** of these once. It is not part of the workflow, and needs approval.

```bash
sudo install -d -o prakash -g prakash -m 755 /var/www/auctions2.0   # only if the folder does not exist yet
sudo chown -R prakash:prakash /var/www/auctions2.0                  # only if it exists and is used by nothing else
```

### 6. PM2 process

The workflow restarts it but never creates it.

1. Run the workflow manually with `target=backend`, `backend_bootstrap=true` and `dry_run=false`. This builds the first release and creates `current`; PM2 is not touched.
2. On the server:
   ```bash
   cp <repo>/deploy/ecosystem.config.example.cjs /home/prakash/apps/auctions2.0/shared/ecosystem.config.cjs
   # edit "name" if needed, then:
   pm2 start /home/prakash/apps/auctions2.0/shared/ecosystem.config.cjs
   curl -s http://127.0.0.1:5001/api/health
   pm2 save    # optional: saves the CURRENT list of ALL your PM2 processes for reboot
   ```
3. Set the variable `PM2_APP_NAME` to that name.

**If an AuctionHub PM2 process already runs from another folder,** the workflow refuses to restart it, because its working directory must be `/home/prakash/apps/auctions2.0/current`. Moving it means `pm2 delete <old-name>` and then the `pm2 start` above, which causes a few seconds of downtime. Do this by hand only after approval.

### 7. Apache and the domain

These are prerequisites, not changed by the workflow. Apache must serve `/var/www/auctions2.0`, fall back to `index.html` for app routes, and proxy `/api` to `http://127.0.0.1:5001`. Check with `apachectl -S` (read-only). Pointing `madrasauction.com` at AuctionHub is a separate decision.

That domain currently serves the existing site, including the `/uploads/...` images AuctionHub uses through `MEDIA_BASE_URL`. Those must keep working after any switch.

## Testing safely before enabling production

1. Open a pull request with these files. Only CI runs; check both CI jobs pass. The local-MySQL suites show as *skipped* on GitHub, which is expected.
2. Merge it with `DEPLOY_ENABLED` unset. The push runs CI only, and the deploy jobs are skipped.
3. Add the secrets. Then **Run workflow** with `target=both` and `dry_run=true`. This checks:
   - the SSH key and pinned host key;
   - folders and write access;
   - `shared/.env`;
   - Node, npm and PM2;
   - that the PM2 process exists and runs from `current`.

   Fix whatever it reports and repeat until it is green.
4. Do the one-time bootstrap (step 6) if there is no PM2 process yet.
5. Run `target=frontend`, `dry_run=false`. Check `/var/www/auctions2.0` and the server log. If the domain isn't pointed there yet, the public site is unaffected.
6. Run `target=backend`, `dry_run=false`. Watch the health check in the log. Optionally test rollback (below).
7. Set `DEPLOY_ENABLED=true`. From now on, pushes to `main` deploy automatically.

## Rollback

- **Backend:** switch to the previous release and restart the same PM2 process. Run this from a checkout:
  ```bash
  ssh <user>@<host> -p <port> "APP_ROOT=/home/prakash/apps/auctions2.0 PM2_APP_NAME=<name> BACKEND_PORT=5001 bash -s -- rollback" < deploy/remote-backend.sh
  ```
- **Frontend:** restore a backup:
  ```bash
  tar -xzf /home/prakash/apps/auctions2.0/frontend-backups/before-<id>.tar.gz -C /var/www/auctions2.0
  ```

After a rollback, the next run with changed code redeploys. Revert the commit first if the code is at fault.

## Assumptions

- The deploy user owns `/home/prakash/apps/auctions2.0` and can run `node`, `npm` and `pm2` over non-interactive SSH. nvm installs are detected.
- The server has `tar`, `sha256sum` and coreutils. `flock` is used if present.
- The frontend is served at the domain root, which is Vite's default `base: '/'`.
