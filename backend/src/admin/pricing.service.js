/**
 * Admin pricing plans: list, add, edit, enable/disable, show/hide. No delete (a plan is disabled instead; payment
 * orders refer to it by slug). Writes run in one transaction on the restricted WRITER pool (writerDb.js); the
 * list reads through the READ ONLY pool. After each commit: the public pricing cache is cleared (the Pricing page
 * shows the change on its next request) and one audit entry is logged (field names only).
 *
 * Price changes never touch payment orders or subscriptions: an order keeps the name, months and amount it was
 * created with (migration 004), and a Premium period is recorded only on that order, by a verified payment. The shared
 * users table is never written by a purchase (decision 28 Dec 2026: Premium is read from Auctions2.0's paid orders).
 */
import { ApiError } from '../utils/ApiError.js';
import { pricingRepository, PLAN_COLUMNS } from '../pricing/pricing.repository.js';
import { invalidatePricing, NOT_SET_UP, pricingApproved } from '../pricing/pricing.config.js';
import { originalPriceOk } from './pricing.schemas.js';
import { inTransaction } from './admin.write.repository.js';
import { nowIstMicro } from './admin.write.service.js';

const ACCESS = new Set(['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'WRITER_NOT_CONFIGURED']);
const MISSING = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR']);
const VALUE = new Set(['ER_CHECK_CONSTRAINT_VIOLATED', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', 'ER_WARN_DATA_OUT_OF_RANGE',
  'ER_DATA_OUT_OF_RANGE', 'ER_BAD_NULL_ERROR', 'ER_INVALID_JSON_TEXT', 'ER_DATA_TOO_LONG', 'WARN_DATA_TRUNCATED']);

const notSetUp = () => ApiError.unavailable('Pricing plans are not set up in the database yet (migration 005 has not been applied). Nothing was saved.', 'PRICING_NOT_CONFIGURED');
export function pricingError(e) {
  const code = e?.code ?? e?.cause?.code;
  if (MISSING.has(code)) return notSetUp();
  if (ACCESS.has(code)) return ApiError.unavailable('The database did not accept the change. Nothing was saved. The writer account may be missing access to pricing plans.', 'ADMIN_WRITER_UNAVAILABLE');
  if (VALUE.has(code)) return ApiError.badRequest('The database refused a value. Nothing was saved. Check the fields and try again.');
  if (code === 'ER_DUP_ENTRY') return ApiError.conflict('A plan with this code already exists. Choose a different plan code.', 'ADMIN_DUPLICATE_PLAN');
  if (code === 'ER_LOCK_DEADLOCK' || code === 'ER_LOCK_WAIT_TIMEOUT') return ApiError.unavailable('The database was busy. Nothing was saved. Please try again.', 'ADMIN_WRITE_BUSY');
  return e;
}

/** camelCase body → column values. Features are stored as a JSON array. */
function toColumns(body) {
  const out = {};
  for (const [field, column] of Object.entries(PLAN_COLUMNS)) {
    if (!(field in body)) continue;
    const v = body[field];
    out[column] = field === 'features' ? JSON.stringify(v) : field === 'enabled' || field === 'visible' ? (v ? 1 : 0) : v;
  }
  return out;
}

const same = (field, a, b) => (field === 'features' ? JSON.stringify(a) === JSON.stringify(b) : (a ?? null) === (b ?? null));

/**
 * @param deps.getPool    () => writer pool
 * @param deps.readQuery  READ ONLY adapter { query(sql, params) → [rows] }
 * @param deps.audit      (entry) => void, admin.audit.js
 * @param deps.onChange   () => void after each commit (clears the public pricing cache)
 * @param deps.checkoutApproved () => boolean, PRICING_APPROVED: whether published plans may be SOLD (they are shown either way)
 */
export function createPricingAdminService({ getPool, readQuery, audit = () => {}, onChange = invalidatePricing, now = nowIstMicro, checkoutApproved = () => pricingApproved() }) {
  const run = async (fn) => {
    try { return await inTransaction(getPool(), fn); } catch (e) { throw pricingError(e); }
  };
  const after = async (admin, action, key, fields) => {
    onChange();
    await audit({ at: now(), adminId: admin.id, role: admin.role, action, table: 'auctionhub_pricing_plans', key: String(key), fields });
  };
  const notFound = () => ApiError.notFound('That pricing plan does not exist.', 'PRICING_PLAN_NOT_FOUND');

  return {
    async list() {
      try {
        const plans = await pricingRepository.allPlans(readQuery);
        return { configured: true, checkoutApproved: checkoutApproved(), plans };
      } catch (e) {
        if (NOT_SET_UP.has(e?.code ?? e?.cause?.code)) return { configured: false, checkoutApproved: checkoutApproved(), plans: [] };
        throw e;
      }
    },

    async create(admin, body) {
      const at = now();
      const plan = await run(async (conn) => {
        if (await pricingRepository.planIdBySlug(conn, body.slug)) {
          throw ApiError.conflict('A plan with this code already exists. Choose a different plan code.', 'ADMIN_DUPLICATE_PLAN');
        }
        const id = await pricingRepository.insert(conn, {
          ...toColumns(body), slug: body.slug, version: 1, created_by: admin.id, updated_by: admin.id, created_at: at, updated_at: at,
        });
        return pricingRepository.plan(conn, id);
      });
      await after(admin, 'pricing.create', plan.id, Object.keys(body));
      return plan;
    },

    async update(admin, id, { version, ...changes }) {
      const out = await run(async (conn) => {
        const stored = await pricingRepository.plan(conn, id);
        if (!stored) throw notFound();
        if (stored.version !== version) {
          throw ApiError.conflict('Someone else changed this plan after you opened it. Reload to see their changes, then edit again.', 'ADMIN_EDIT_CONFLICT');
        }
        // An edit may send only one of the two prices, so the pair is checked against what is stored.
        const next = { ...stored, ...changes };
        if (!originalPriceOk(next.priceInr, next.originalPriceInr)) {
          throw ApiError.badRequest('The original price must be higher than the current price. Change or clear it. Nothing was saved.');
        }
        const changed = Object.keys(changes).filter((f) => !same(f, stored[f], changes[f]));
        if (!changed.length) return { plan: stored, changed };
        const values = toColumns(Object.fromEntries(changed.map((f) => [f, changes[f]])));
        const okUpdate = await pricingRepository.update(conn, id, version, { ...values, updated_by: admin.id, updated_at: now() });
        if (!okUpdate) throw ApiError.conflict('Someone else changed this plan after you opened it. Reload to see their changes, then edit again.', 'ADMIN_EDIT_CONFLICT');
        return { plan: await pricingRepository.plan(conn, id), changed };
      });
      if (out.changed.length) await after(admin, 'pricing.update', id, out.changed);
      return { ...out.plan, changed: out.changed };
    },
  };
}
