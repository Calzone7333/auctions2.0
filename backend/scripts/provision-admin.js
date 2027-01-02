#!/usr/bin/env node
// Creates ONE Admin Panel account in auctionhub_admins, or recovers an existing one. See docs/admin-auth.md.
//
//   node --env-file=.env.localcopy scripts/provision-admin.js --email ops@example.com --name "Ops Lead" --role SUPER_ADMIN [--activate]
//        → dry run: validates and checks prerequisites, writes NOTHING, shows no secrets
//   … add --execute to create the account (only when the owner has approved and every prerequisite passes)
//
//
// Recovery of an existing account (server command line ONLY; there is no web page or API for this):
//   node --env-file=.env.localcopy scripts/provision-admin.js --reset-password --email owner@example.com [--execute]
//        → new temporary password, shown once on this terminal; must be changed at the next sign-in;
//          also clears any lock and signs the account out everywhere
//   node --env-file=.env.localcopy scripts/provision-admin.js --unlock --email owner@example.com [--execute]
//        → clears the failed-attempt count and the 15-minute lock; password and sessions unchanged
// The per-email sign-in rate limit is held in the server's memory; it clears after 15 minutes or a server restart.
//
// Status (25 Dec 2026): NOT to be run with --execute. The table doesn't exist and the owner hasn't approved it.
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { checkAdminAuthPrerequisites } from '../src/adminAuth/prerequisites.js';
import { closeAdminDb, getAdminPool } from '../src/adminAuth/adminDb.js';
import { createAdminRepository } from '../src/adminAuth/adminAuth.repository.js';
import { buildProvisioningPlan, describePlan, parseArgs, runProvisioning, runRecovery } from '../src/adminAuth/provisioning.js';
import { localDbProblems } from './assert-local-db.mjs';

const HELP = [
  'Usage: provision-admin.js --email <email> --name "<full name>" [--role VIEWER|ADMIN|SUPER_ADMIN] [--activate] [--execute]',
  '       provision-admin.js --reset-password --email <email> [--execute]',
  '       provision-admin.js --unlock --email <email> [--execute]',
].join('\n');

async function recover(args, cfg) {
  if (args.fullName !== undefined || args.activate || args.role !== 'VIEWER') {
    throw new Error(`--${args.action} takes only --email and --execute.`);
  }
  const result = await runRecovery({
    action: args.action, email: args.email, execute: args.execute, cfg,
    repo: createAdminRepository(() => getAdminPool(cfg)),
    checkPrerequisites: () => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }),
  });
  if (result.missing.length) {
    console.log(`${args.execute ? 'NOT changed' : 'Dry run'}. Waiting for:`);
    for (const m of result.missing) console.log(`  - ${m.message}`);
    return args.execute ? 1 : 0;
  }
  const a = result.admin;
  console.log(`Account: #${a.id} ${a.email} role=${a.role} status=${a.status} locked=${a.locked ? 'yes' : 'no'} failed_attempts=${a.failedLoginCount}`);
  if (result.note) { console.log(result.note); return 0; }
  if (!result.executed) { console.log(`Dry run: nothing changed. Re-run with --execute to ${args.action === 'unlock' ? 'unlock the account' : 'reset the password'}.`); return 0; }
  if (args.action === 'unlock') { console.log('Unlocked: failed attempts cleared. The password is unchanged.'); return 0; }
  // Written straight to the interactive terminal (TTY checked in main); never to a log file or pipe.
  process.stdout.write('\nPassword reset. Every existing session of this account has been signed out. Clear this screen after use.\n');
  process.stdout.write(`  Temporary password (must be changed at the next sign-in): ${result.secrets.tempPassword}\n`);
  if (a.status !== 'ACTIVE') console.log(`  The account is still ${a.status}; this command does not change its status.`);
  return 0;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return 0; }
  const cfg = readAdminAuthConfig();
  // Outside the production server, only the local test MySQL may be used (backend/.env says NODE_ENV=development but
  // points at production through a tunnel, so NODE_ENV alone is not enough). The production server is Linux; on a
  // Windows developer PC the guard applies even with NODE_ENV=production (e.g. a copied server .env).
  if (process.env.NODE_ENV !== 'production' || process.platform === 'win32') {
    const unsafe = localDbProblems();
    if (unsafe.length) {
      console.error('Refusing: not a safe local database configuration. Use --env-file=.env.localcopy locally.');
      for (const p of unsafe) console.error(`  - ${p}`);
      return 2;
    }
  }
  if (args.execute && !process.stdout.isTTY) {
    console.error('Refusing --execute without an interactive terminal: the one-time password must not end up in a log or pipe.');
    return 2;
  }
  if (args.action) return recover(args, cfg);
  const plan = await buildProvisioningPlan(args, cfg);
  console.log(`Plan: ${describePlan(plan)}`);

  const result = await runProvisioning({
    plan, execute: args.execute,
    repo: createAdminRepository(() => getAdminPool(cfg)),
    checkPrerequisites: () => checkAdminAuthPrerequisites({ cfg, getPool: getAdminPool }),
  });
  if (result.missing.length) {
    console.log(`${args.execute ? 'NOT created' : 'Dry run'}. Waiting for:`);
    for (const m of result.missing) console.log(`  - ${m.message}`);
    return args.execute ? 1 : 0;
  }
  if (!result.executed) { console.log('Dry run: all prerequisites pass. Re-run with --execute to create the account.'); return 0; }

  // Written straight to the interactive terminal (TTY checked above); never to a log file or pipe.
  process.stdout.write(`\nCreated admin #${result.id}. Give this to the person over a secure channel, then clear this screen.\n`);
  process.stdout.write(`  Temporary password (must be changed at first sign-in): ${plan.secrets.tempPassword}\n`);
  if (plan.record.status === 'DISABLED') console.log('  The account is DISABLED until activated (status = ACTIVE), by separate approval.');
  return 0;
}

main().then((code) => closeAdminDb().finally(() => process.exit(code)), (e) => {
  console.error(e.message);
  closeAdminDb().finally(() => process.exit(1));
});
