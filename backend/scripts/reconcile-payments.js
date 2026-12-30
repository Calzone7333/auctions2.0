/**
 * Compare our payment orders with Razorpay (src/payments/reconcile.js). Prints ids and outcomes only.
 *   npm run payments:reconcile -- [--days 7]            report only (the default)
 *   npm run payments:reconcile -- [--days 7] --apply    also record what is missing
 * Uses the app's own payment settings and refuses to run while any of them is missing or unsafe.
 */
import { readPaymentsConfig } from '../src/payments/payments.config.js';
import { checkPaymentsDb, getPaymentsPool } from '../src/payments/paymentsDb.js';
import { createPaymentsRepository } from '../src/payments/payments.repository.js';
import { createRazorpayGateway } from '../src/payments/razorpay.gateway.js';
import { reconcile } from '../src/payments/reconcile.js';

const args = process.argv.slice(2);
const at = args.indexOf('--days');
const days = at < 0 ? 7 : Number(args[at + 1]);
const unknown = args.filter((a, i) => a !== '--apply' && a !== '--days' && i !== at + 1);
async function main() {
  if (unknown.length || !Number.isInteger(days) || days < 1 || days > 90) throw new Error('Usage: reconcile-payments.js [--days 1..90] [--apply]');
  const cfg = readPaymentsConfig();
  if (cfg.problems.length) throw new Error(`Payments are not available: ${cfg.problems.join('; ')}`);
  const pool = getPaymentsPool(cfg);
  const problems = await checkPaymentsDb(pool, cfg.db.database);
  if (problems.length) throw new Error(`Payments are not available: ${problems.join('; ')}`);
  const repo = createPaymentsRepository(() => pool, { legacyTimeZone: cfg.legacyTimeZone, otherPremiumVerified: cfg.access.otherPremiumVerified });
  const r = await reconcile({ cfg, repo, gateway: createRazorpayGateway(cfg), days, apply: args.includes('--apply') });
  console.log(`${r.mode.toUpperCase()} mode, last ${days} day(s): ${r.checked} order(s) checked, ${r.failedLookups} could not be looked up, ${r.findings.length} difference(s)${r.applied ? '' : ' (report only)'}.`);
  for (const f of r.findings) console.log(`  ${f.action} ${f.order} ${f.payment}${f.outcome ? ` -> ${f.outcome}` : ''}`);
  return r.failedLookups ? 1 : 0;
}
main().then((c) => process.exit(c), (e) => { console.error(e.code && !e.message ? e.code : e.message); process.exit(1); });
