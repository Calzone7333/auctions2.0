#!/usr/bin/env node
// Creates ONE Admin Panel account in auctionhub_admins. See docs/admin-auth.md.
//
//   node --env-file=.env scripts/provision-admin.js --email ops@example.com --name "Ops Lead" --role SUPER_ADMIN [--activate]
//        → dry run: validates and checks prerequisites, writes NOTHING, shows no secrets
//   … add --execute to create the account (only when the owner has approved and every prerequisite passes)
//
// Status (25 Dec 2026): NOT to be run with --execute. The table doesn't exist and the owner hasn't approved it.
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { checkAdminAuthPrerequisites } from '../src/adminAuth/prerequisites.js';
import { closeAdminDb, getAdminPool } from '../src/adminAuth/adminDb.js';
import { createAdminRepository } from '../src/adminAuth/adminAuth.repository.js';
import { buildProvisioningPlan, describePlan, parseArgs, runProvisioning } from '../src/adminAuth/provisioning.js';

const HELP = 'Usage: provision-admin.js --email <email> --name "<full name>" [--role VIEWER|ADMIN|SUPER_ADMIN] [--activate] [--execute]';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return 0; }
  const cfg = readAdminAuthConfig();
  if (args.execute && !process.stdout.isTTY) {
    console.error('Refusing --execute without an interactive terminal: the one-time password must not end up in a log or pipe.');
    return 2;
  }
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
