// EXAMPLE ONLY: used once, by hand, during initial setup (deploy/README.md, step 6). The workflow never
// reads, copies or starts this file and never creates PM2 processes.
// Copy it to /home/prakash/apps/auctions2.0/shared/ecosystem.config.cjs on the server, check the
// name, then: pm2 start /home/prakash/apps/auctions2.0/shared/ecosystem.config.cjs
// Secrets do NOT belong here: the backend reads them from current/.env (a symlink to shared/.env).
module.exports = {
  apps: [
    {
      name: 'auctionhub-api', // must equal the PM2_APP_NAME repository variable; must not clash with other apps
      cwd: '/home/prakash/apps/auctions2.0/current', // the symlink, NOT a releases/<id> folder
      script: 'src/server.js',
      node_args: '--env-file-if-exists=.env', // same as `npm start`; .env -> shared/.env (needs Node 22.9+)
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s',
      kill_timeout: 10000, // the server closes the DB pool on SIGINT
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
