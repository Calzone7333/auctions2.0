/**
 * SQL for payment orders and webhook events. Every value is bound. Nothing here WRITES the shared `users` or `payments`
 * tables (decision 28 Dec 2026): the Premium period lives on the paid order row (access_starts_at / access_ends_at), and
 * sign-in reads it from there (auth/session.repository.js). The one read of `users`: a running Premium period the other
 * application gave (account_type, plan_expiry_date), but only for an account whose Premium a person has verified
 * (paymentMode.js): that purchase starts after it instead of overlapping it.
 *
 * Granting happens in one place, confirmPaid(), used by both the browser's verify call and the webhook. It locks all
 * of the buyer's orders first, so simultaneous calls run one after the other and only the first one grants.
 */
const ORDER = `id, receipt, user_id AS userId, plan_id AS planId, plan_name AS planName, duration_months AS months,
  amount_paise AS amount, currency, mode, status, razorpay_order_id AS razorpayOrderId, razorpay_payment_id AS razorpayPaymentId,
  paid_at AS paidAt, access_starts_at AS accessStartsAt, access_ends_at AS accessEndsAt,
  refunded_paise AS refunded, refunded_at AS refundedAt, created_at AS createdAt`;
const toOrder = (r) => r && ({ ...r, userId: Number(r.userId), amount: Number(r.amount), months: Number(r.months), refunded: Number(r.refunded) });

const isDuplicate = (e, key) => e.code === 'ER_DUP_ENTRY' && String(e.message).includes(key);

/** users.plan_expiry_date is in the other application's clock (auth/legacyClock.js); this gives it in UTC. */
const utcFromLegacy = (tz, col) => (tz === 'SYSTEM'
  ? [`(${col} - INTERVAL TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) SECOND)`, []]
  : [`CONVERT_TZ(${col}, ?, '+00:00')`, [tz]]);

export function createPaymentsRepository(getPool, { legacyTimeZone = 'SYSTEM', otherPremiumVerified = () => false } = {}) {
  const [otherAppEnd, otherAppEndParams] = utcFromLegacy(legacyTimeZone, 'plan_expiry_date');
  /** Runs fn(conn) in one transaction; any error rolls everything back. A deadlock victim is retried from the start. */
  async function transaction(fn) {
    for (let attempt = 1; ; attempt += 1) {
      const conn = await getPool().getConnection();
      try {
        await conn.beginTransaction();
        const out = await fn(conn);
        await conn.commit();
        return out;
      } catch (e) {
        await conn.rollback().catch(() => {});
        if (e.code !== 'ER_LOCK_DEADLOCK' || attempt >= 3) throw e;
      } finally {
        conn.release();
      }
    }
  }

  const ownerOf = async (conn, razorpayOrderId) => {
    const [[r]] = await conn.query('SELECT user_id AS userId FROM auctionhub_payment_orders WHERE razorpay_order_id = ?', [razorpayOrderId]);
    return r?.userId ?? null;
  };
  /** Locks every order of the buyer, in id order (so two transactions can't lock them crosswise). */
  const lockOrders = async (conn, userId) => {
    const [rows] = await conn.query(`SELECT ${ORDER} FROM auctionhub_payment_orders WHERE user_id = ? ORDER BY id FOR UPDATE`, [userId]);
    return rows.map(toOrder);
  };

  /** Marks the order paid and grants its access period, once. → outcome string. */
  async function confirmPaid(conn, { razorpayOrderId, paymentId, amount, currency, mode, source }) {
    const userId = await ownerOf(conn, razorpayOrderId);
    if (userId == null) return 'unknown_order';
    const orders = await lockOrders(conn, userId);
    const order = orders.find((o) => o.razorpayOrderId === razorpayOrderId);
    if (order.mode !== mode) return 'mode_mismatch';
    if (order.amount !== amount || order.currency !== currency) return 'amount_mismatch';
    if (order.status === 'paid') return order.razorpayPaymentId === paymentId ? 'already_paid' : 'extra_payment';

    // A renewal bought early starts when the current period ends, so no paid time is lost: the buyer's paid orders here,
    // and verified Premium the other application gave that is still running (read only; that table is never written).
    const [[{ now }]] = await conn.query('SELECT UTC_TIMESTAMP(6) AS now');
    const [[other]] = !otherPremiumVerified(userId) ? [[]] : await conn.query(
      `SELECT DATE_FORMAT(${otherAppEnd}, '%Y-%m-%d %H:%i:%s.%f') AS endsAt FROM users
        WHERE id = ? AND account_type = 'PREMIUM' AND plan_expiry_date IS NOT NULL`, [...otherAppEndParams, userId]);
    const starts = [...orders.filter((o) => o.status === 'paid' && o.mode === mode && !o.refundedAt).map((o) => o.accessEndsAt), other?.endsAt]
      .filter(Boolean).reduce((a, b) => (b > a ? b : a), now);
    try {
      await conn.query(
        `UPDATE auctionhub_payment_orders
            SET status = 'paid', razorpay_payment_id = ?, confirmed_by = ?, failure_code = NULL, paid_at = ?,
                access_starts_at = ?, access_ends_at = DATE_ADD(?, INTERVAL ? MONTH), updated_at = ?
          WHERE id = ? AND status <> 'paid'`,
        [paymentId, source, now, starts, starts, order.months, now, order.id]);
    } catch (e) {
      if (isDuplicate(e, 'uk_ahpo_rzp_payment')) return 'payment_reused';
      throw e;
    }
    return 'granted';
  }

  /** Records a failed attempt. A paid order is never changed: Razorpay may deliver events out of order. */
  async function recordFailure(conn, { razorpayOrderId, mode, failureCode }) {
    const userId = await ownerOf(conn, razorpayOrderId);
    if (userId == null) return 'unknown_order';
    const order = (await lockOrders(conn, userId)).find((o) => o.razorpayOrderId === razorpayOrderId);
    if (order.mode !== mode) return 'mode_mismatch';
    if (order.status === 'paid') return 'already_paid';
    await conn.query("UPDATE auctionhub_payment_orders SET status = 'attempt_failed', failure_code = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?", [failureCode, order.id]);
    return 'attempt_failed';
  }

  /**
   * Records the total refunded so far (never less than before). A full refund ends the Premium this order gave. A refund
   * for an order we never saw paid first confirms the payment, so a late payment event can't give Premium afterwards.
   */
  async function recordRefund(conn, { razorpayOrderId, paymentId, amount, currency, refunded, mode, source }) {
    const userId = await ownerOf(conn, razorpayOrderId);
    if (userId == null) return 'unknown_order';
    const find = async () => {
      const orders = await lockOrders(conn, userId);
      return { orders, order: orders.find((o) => o.razorpayOrderId === razorpayOrderId) };
    };
    let { orders, order } = await find();
    if (order.mode !== mode) return 'mode_mismatch';
    if (order.status !== 'paid') {
      const confirmed = await confirmPaid(conn, { razorpayOrderId, paymentId, amount, currency, mode, source });
      if (confirmed !== 'granted') return confirmed;
      ({ orders, order } = await find());
    }
    if (order.razorpayPaymentId !== paymentId) return 'other_payment_refunded'; // an extra payment, which never gave Premium
    const total = Math.min(refunded, order.amount);
    if (total <= order.refunded) return 'already_refunded';
    const full = total === order.amount;
    await conn.query(
      `UPDATE auctionhub_payment_orders SET refunded_paise = ?, refunded_at = ${full ? 'UTC_TIMESTAMP(6)' : 'NULL'}, updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
      [total, order.id]);
    if (!full) return 'partly_refunded';
    // A renewal queued behind the refunded period keeps its dates, which may leave a gap: a person decides.
    const queued = orders.some((o) => o.id !== order.id && o.status === 'paid' && o.mode === mode && !o.refundedAt && o.accessStartsAt >= order.accessEndsAt);
    return queued ? 'refunded_with_renewal' : 'refunded';
  }

  return {
    async createOrder({ receipt, userId, plan, amount, currency, mode }) {
      await getPool().query(
        `INSERT INTO auctionhub_payment_orders (receipt, user_id, plan_id, plan_name, duration_months, amount_paise, currency, mode, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'creating', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))`,
        [receipt, userId, plan.id, plan.name, plan.durationMonths, amount, currency, mode]);
    },
    async attachRazorpayOrder(receipt, razorpayOrderId) {
      const [r] = await getPool().query(
        "UPDATE auctionhub_payment_orders SET razorpay_order_id = ?, status = 'created', updated_at = UTC_TIMESTAMP(6) WHERE receipt = ? AND status = 'creating'", [razorpayOrderId, receipt]);
      if (r.affectedRows !== 1) throw new Error('Payment order row was not updated');
    },
    async markCreateFailed(receipt) {
      await getPool().query("UPDATE auctionhub_payment_orders SET status = 'create_failed', updated_at = UTC_TIMESTAMP(6) WHERE receipt = ? AND status = 'creating'", [receipt]);
    },
    /** The order only if it belongs to this user; otherwise null (the caller answers 404 either way). */
    async findForUser(receipt, userId, modes = ['live']) {
      const [[r]] = await getPool().query(`SELECT ${ORDER} FROM auctionhub_payment_orders WHERE receipt = ? AND user_id = ? AND mode IN (?)`, [receipt, userId, modes]);
      return toOrder(r) ?? null;
    },
    /** This member's payments, newest first. Checkouts that were opened and left are not payments, so they are left out. */
    async listForUser(userId, modes = ['live'], limit = 50) {
      const [rows] = await getPool().query(
        `SELECT ${ORDER} FROM auctionhub_payment_orders WHERE user_id = ? AND mode IN (?) AND status IN ('paid', 'attempt_failed') ORDER BY id DESC LIMIT ?`, [userId, modes, limit]);
      return rows.map(toOrder);
    },
    /** Orders reconciliation asks Razorpay about: everything of this mode that reached Razorpay in the last `days` days. */
    async listForReconcile(mode, days) {
      const [rows] = await getPool().query(
        `SELECT ${ORDER} FROM auctionhub_payment_orders
          WHERE mode = ? AND razorpay_order_id IS NOT NULL AND created_at >= UTC_TIMESTAMP(6) - INTERVAL ? DAY ORDER BY id`, [mode, days]);
      return rows.map(toOrder);
    },
    recordRefund: (p) => transaction((conn) => recordRefund(conn, { ...p, source: 'verify' })),
    confirmPayment: (p) => transaction((conn) => confirmPaid(conn, { ...p, source: 'verify' })),

    /**
     * One webhook event, all or nothing: the event row and its effect commit together, so a failure leaves no trace and
     * Razorpay's retry is processed as new. The same event id arriving twice at once waits on the unique key.
     */
    async processEvent({ eventId, type, ...p }) {
      return transaction(async (conn) => {
        // The Razorpay account may also serve the other application: its orders are not ours and are not stored.
        if ((await ownerOf(conn, p.razorpayOrderId)) == null) return 'unknown_order';
        const act = { 'payment.failed': recordFailure, 'refund.processed': recordRefund }[type] ?? confirmPaid;
        const outcome = await act(conn, { ...p, source: 'webhook' });
        try {
          await conn.query(
            `INSERT INTO auctionhub_payment_events (event_id, event_type, mode, razorpay_order_id, razorpay_payment_id, outcome, received_at)
             VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))`, [eventId, type, p.mode, p.razorpayOrderId, p.paymentId, outcome]);
        } catch (e) {
          // Seen before: undo this run completely.
          if (isDuplicate(e, 'uk_ahpe_event')) throw Object.assign(new Error('duplicate event'), { code: 'DUPLICATE_EVENT' });
          throw e;
        }
        return outcome;
      }).catch((e) => { if (e.code === 'DUPLICATE_EVENT') return 'duplicate_event'; throw e; });
    },
  };
}
