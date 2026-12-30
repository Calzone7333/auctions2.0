/**
 * Purchases made on THIS site (auctionhub_payment_orders / _events, migrations 004 and 007): read-only, SELECT only.
 * The other application's `payments` table is separate (admin.insights.js) and never added to these figures.
 *
 * Revenue means LIVE payments minus refunds. Test payments are no money: always counted and labelled apart.
 * Privacy: the buyer is an account id only; no name, email or phone is read. Razorpay ids are shown so a payment can be
 * found on the Razorpay Dashboard. Razorpay events with an invalid signature are refused and never stored.
 */
import { ApiError } from '../utils/ApiError.js';
import { NEEDS_REVIEW } from '../payments/payments.service.js';
import { GRANT_ERRORS } from './admin.insights.js';

const num = (v) => Number(v ?? 0);
const rupees = (paise) => num(paise) / 100;
const utcIso = (v) => (v ? `${String(v).replace(' ', 'T').slice(0, 23)}Z` : null);
const REVIEW = [...NEEDS_REVIEW];

const meta = (f, total) => ({ page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) });

/** @param query (sql, params) => rows: the admin account-data read connection */
export function createPurchasesService({ query }) {
  const guarded = (fn) => async (...args) => {
    try { return await fn(...args); } catch (e) {
      if (GRANT_ERRORS.has(e.code)) throw ApiError.unavailable("Purchases can't be read yet: the payment tables or a read permission are missing.", 'ADMIN_DATA_UNAVAILABLE');
      throw e;
    }
  };

  return {
    /** { live, test } each with { orders, paid, failed, refunded, gross, refunds, net, activePremium }, plus events to review. */
    summary: guarded(async () => {
      const [orders, events] = await Promise.all([
        query(`SELECT mode, COUNT(*) AS orders, SUM(status = 'paid') AS paid, SUM(status = 'attempt_failed') AS failed,
                      SUM(refunded_at IS NOT NULL) AS refunded, SUM(IF(status = 'paid', amount_paise, 0)) AS gross, SUM(refunded_paise) AS refunds,
                      COUNT(DISTINCT IF(status = 'paid' AND refunded_at IS NULL AND access_starts_at <= UTC_TIMESTAMP(6) AND access_ends_at > UTC_TIMESTAMP(6), user_id, NULL)) AS active
                 FROM auctionhub_payment_orders GROUP BY mode`),
        query('SELECT mode, COUNT(*) AS n FROM auctionhub_payment_events WHERE outcome IN (?) GROUP BY mode', [REVIEW]),
      ]);
      const of = (mode) => {
        const r = orders.find((o) => o.mode === mode) ?? {};
        return {
          orders: num(r.orders), paid: num(r.paid), failed: num(r.failed), refunded: num(r.refunded),
          gross: rupees(r.gross), refunds: rupees(r.refunds), net: rupees(num(r.gross) - num(r.refunds)), activePremium: num(r.active),
          needsReview: num(events.find((e) => e.mode === mode)?.n),
        };
      };
      return { currency: 'INR', live: of('live'), test: of('test') };
    }),

    list: guarded(async (f) => {
      const where = ['1 = 1']; const params = [];
      if (f.mode) { where.push('mode = ?'); params.push(f.mode); }
      if (f.status === 'refunded') where.push('refunded_at IS NOT NULL');
      else if (f.status) { where.push('status = ? AND refunded_at IS NULL'); params.push(f.status); }
      const w = where.join(' AND ');
      const [rows, [{ total }]] = await Promise.all([
        query(`SELECT id, receipt, user_id, plan_name, duration_months, amount_paise, currency, mode, status, razorpay_order_id, razorpay_payment_id,
                      confirmed_by, failure_code, paid_at, access_starts_at, access_ends_at, refunded_paise, refunded_at, created_at
                 FROM auctionhub_payment_orders WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, f.limit, (f.page - 1) * f.limit]),
        query(`SELECT COUNT(*) AS total FROM auctionhub_payment_orders WHERE ${w}`, params),
      ]);
      return {
        items: rows.map((r) => ({
          id: num(r.id), reference: r.receipt, accountId: num(r.user_id), plan: r.plan_name, months: num(r.duration_months),
          amount: rupees(r.amount_paise), currency: r.currency, mode: r.mode, status: r.refunded_at ? 'refunded' : r.status,
          razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id, confirmedBy: r.confirmed_by, failureCode: r.failure_code,
          paidAt: utcIso(r.paid_at), accessStartsAt: utcIso(r.access_starts_at), accessEndsAt: utcIso(r.access_ends_at),
          refundedAmount: rupees(r.refunded_paise), refundedAt: utcIso(r.refunded_at), createdAt: utcIso(r.created_at),
        })),
        meta: meta(f, num(total)),
      };
    }),

    events: guarded(async (f) => {
      const where = ['1 = 1']; const params = [];
      if (f.mode) { where.push('mode = ?'); params.push(f.mode); }
      if (f.review) { where.push('outcome IN (?)'); params.push(REVIEW); }
      const w = where.join(' AND ');
      const [rows, [{ total }]] = await Promise.all([
        query(`SELECT id, event_type, mode, razorpay_order_id, razorpay_payment_id, outcome, received_at
                 FROM auctionhub_payment_events WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, f.limit, (f.page - 1) * f.limit]),
        query(`SELECT COUNT(*) AS total FROM auctionhub_payment_events WHERE ${w}`, params),
      ]);
      return {
        items: rows.map((r) => ({
          id: num(r.id), type: r.event_type, mode: r.mode, razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id,
          outcome: r.outcome, needsReview: NEEDS_REVIEW.has(r.outcome), receivedAt: utcIso(r.received_at),
        })),
        meta: meta(f, num(total)),
      };
    }),
  };
}
