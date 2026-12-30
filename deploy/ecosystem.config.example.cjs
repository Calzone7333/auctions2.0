// EXAMPLE ONLY, for reference or for rebuilding the server by hand. The "auctions2.0" process already exists on the
// server and must not be recreated for a deploy: the workflow only restarts it, and never reads or copies this file.
// <APP_ROOT> is the application folder on the server. Secrets do NOT belong here: the backend reads them from
// <APP_ROOT>/backend/.env, which deploys never touch. That file also sets PORT=5001.
module.exports = {
  apps: [
    {
      name: 'auctions2.0', // the workflow restarts exactly this name
      cwd: '<APP_ROOT>/backend', // the backend folder itself: no releases/ folder, no "current" symlink
      script: 'src/server.js',
      node_args: '--env-file-if-exists=.env', // same as `npm start` (needs Node 22.9+)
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
