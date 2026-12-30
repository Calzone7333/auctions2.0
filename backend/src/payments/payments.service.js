import { randomBytes } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { HANDLED_EVENTS, REFUND_EVENT, paymentEventSchema, refundEventSchema } from './payments.schemas.js';

const utcIso = (v) => (v ? `${String(v).replace(' ', 'T').slice(0, 23)}Z` : null);
const code = (v) => String(v ?? 'UNKNOWN').replace(/[^A-Za-z0-9_]/g, '').slice(0, 64) || 'UNKNOWN';
/** Money and access don't agree: a person has to look at these. Also used by the admin payments page. */
export const NEEDS_REVIEW = new Set(['amount_mismatch', 'mode_mismatch', 'extra_payment', 'payment_reused', 'partly_refunded', 'refunded_with_renewal']);
const LOGGED = new Set(['granted', 'refunded', ...NEEDS_REVIEW]);

export const publicOrder = (o) => ({
  id: o.receipt,
  /** 'test' = no real money. The pages label it. */
  mode: o.mode,
  // create_failed: Razorpay never had the order, so nothing can still arrive for it.
  status: o.status === 'paid' ? (o.refundedAt ? 'refunded' : 'paid') : (o.status === 'attempt_failed' || o.status === 'create_failed') ? 'failed' : 'pending',
  plan: { id: o.planId, name: o.planName, durationMonths: o.months },
  amount: o.amount,
  currency: o.currency,
  accessStartsAt: utcIso(o.accessStartsAt),
  accessEndsAt: utcIso(o.accessEndsAt),
  refundedAmount: o.refunded ?? 0,
  createdAt: utcIso(o.createdAt),
  paidAt: utcIso(o.paidAt),
});

/**
 * @param deps.cfg         readPaymentsConfig()
 * @param deps.repo        createPaymentsRepository()
 * @param deps.gateway     createRazorpayGateway()
 * @param deps.loadPricing () => { available, pricing } (pricing/pricing.config.js): the only source of amounts
 * @param deps.log         (line) => void. Lines carry order/payment ids and outcomes only
 */
export function createPaymentsService({ cfg, repo, gateway, loadPricing, log = () => {} }) {
  const { mode, access } = cfg;
  /** Test orders are shown only while the site is in test mode; live ones always. */
  const visibleModes = mode === 'test' ? ['live', 'test'] : ['live'];
  const report = (source, outcome, ids) => {
    if (LOGGED.has(outcome)) log(`[payments] ${mode} ${NEEDS_REVIEW.has(outcome) ? 'NEEDS REVIEW ' : ''}${outcome} via ${source}: ${ids.razorpayOrderId} ${ids.paymentId}`);
  };
  const provider = (what) => (e) => {
    log(`[payments] Razorpay ${what} failed: ${e.providerStatus ?? '-'} ${e.providerCode ?? 'ERROR'}`);
    throw ApiError.unavailable('The payment service did not respond. Please try again shortly.', 'PAYMENT_PROVIDER_UNAVAILABLE');
  };

  return {
    /** What this member may do: { allowed, mode }. The Pricing page asks when checkout isn't open to everyone. */
    checkoutAccess: (user) => ({ allowed: access.canCheckout(user.id), mode }),

    async listOrders(user) {
      return (await repo.listForUser(user.id, visibleModes)).map(publicOrder);
    },

    async createOrder(user, { planId }) {
      if (!access.canCheckout(user.id)) throw ApiError.forbidden('Online payment is coming soon. Your account has not been charged.', 'CHECKOUT_NOT_OPEN');
      const result = await loadPricing();
      if (!result.available) throw ApiError.unavailable('Subscription prices have not been published yet.', 'PRICING_UNAVAILABLE');
      const { plans, currency } = result.pricing;
      const plan = plans.find((p) => p.id === planId);
      if (!plan) throw new ApiError(400, 'That plan is not available.', undefined, 'UNKNOWN_PLAN');
      const amount = plan.priceInr * 100; // paise

      const receipt = `ahp_${randomBytes(16).toString('hex')}`;
      await repo.createOrder({ receipt, userId: user.id, plan, amount, currency, mode });
      let rzp;
      try {
        rzp = await gateway.createOrder({ amount, currency, receipt, notes: { site: 'auctions2.0', plan: plan.id } });
        if (!/^order_[A-Za-z0-9]{6,40}$/.test(rzp?.id ?? '') || Number(rzp.amount) !== amount || rzp.currency !== currency) {
          throw Object.assign(new Error('Unexpected order'), { providerCode: 'UNEXPECTED_ORDER' });
        }
      } catch (e) {
        await repo.markCreateFailed(receipt).catch(() => {});
        return provider('order creation')(e);
      }
      // Saved before the browser hears about it, so no payment can arrive for an order we don't know.
      await repo.attachRazorpayOrder(receipt, rzp.id);
      return { id: receipt, razorpayOrderId: rzp.id, keyId: cfg.keyId, amount, currency, mode, plan: { id: plan.id, name: plan.name, durationMonths: plan.durationMonths } };
    },

    async getOrder(user, id) {
      const order = await repo.findForUser(id, user.id, visibleModes);
      if (!order) throw ApiError.notFound('Order not found');
      return publicOrder(order);
    },

    /** The browser's report of a payment is only a hint: ownership, signature and Razorpay's own record decide. */
    async verify(user, { orderId, paymentId, signature }) {
      const order = await repo.findForUser(orderId, user.id, [mode]);
      if (!order?.razorpayOrderId) throw ApiError.notFound('Order not found');
      const { razorpayOrderId } = order;
      if (!gateway.verifyPaymentSignature({ razorpayOrderId, paymentId, signature })) {
        throw new ApiError(400, 'We could not verify this payment.', undefined, 'PAYMENT_SIGNATURE_INVALID');
      }
      const p = await gateway.fetchPayment(paymentId).catch(provider('payment lookup'));
      const amount = Number(p?.amount);
      if (p?.id !== paymentId || p.order_id !== razorpayOrderId || amount !== order.amount || p.currency !== order.currency) {
        log(`[payments] NEEDS REVIEW payment does not match its order: ${razorpayOrderId} ${paymentId}`);
        throw ApiError.conflict('This payment does not match your order. Please contact support.', 'PAYMENT_MISMATCH');
      }
      if (p.status === 'authorized' || p.status === 'created') return publicOrder(order); // still pending: the webhook finishes it
      if (p.status !== 'captured') throw ApiError.conflict('This payment was not completed.', 'PAYMENT_NOT_CAPTURED');

      const outcome = await repo.confirmPayment({ razorpayOrderId, paymentId, amount, currency: p.currency, mode });
      report('verify', outcome, { razorpayOrderId, paymentId });
      if (outcome !== 'granted' && outcome !== 'already_paid') {
        throw ApiError.conflict('This payment could not be applied to your order. Please contact support.', 'PAYMENT_NOT_APPLIED');
      }
      return publicOrder(await repo.findForUser(orderId, user.id, [mode]));
    },

    /** @param rawBody Buffer, exactly as received. → { outcome }. Throws 400 for anything not signed by Razorpay. */
    async webhook({ rawBody, signature, eventId }) {
      if (!Buffer.isBuffer(rawBody) || !signature || !gateway.verifyWebhookSignature(rawBody, signature)) {
        throw new ApiError(400, 'Invalid webhook signature.', undefined, 'WEBHOOK_SIGNATURE_INVALID');
      }
      let body;
      try { body = JSON.parse(rawBody.toString('utf8')); } catch { throw new ApiError(400, 'Invalid webhook body.', undefined, 'WEBHOOK_INVALID'); }
      if (!HANDLED_EVENTS.includes(body?.event)) return { outcome: 'ignored_event' };
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(eventId ?? '')) throw new ApiError(400, 'Missing webhook event id.', undefined, 'WEBHOOK_INVALID');

      // A payment made without an order (e.g. a payment link of the same Razorpay account) can't be one of ours.
      if (!body.payload?.payment?.entity?.order_id) return { outcome: 'ignored_event' };
      const isRefund = body.event === REFUND_EVENT;
      const parsed = (isRefund ? refundEventSchema : paymentEventSchema).safeParse(body);
      if (!parsed.success) throw new ApiError(400, 'Invalid webhook body.', undefined, 'WEBHOOK_INVALID');
      const { event: type, payload } = parsed.data;
      const p = payload.payment.entity;
      if (payload.order && payload.order.entity.id !== p.order_id) throw new ApiError(400, 'Invalid webhook body.', undefined, 'WEBHOOK_INVALID');
      if (!isRefund && type !== 'payment.failed' && p.status !== 'captured') return { outcome: 'ignored_not_captured' };

      const ids = { razorpayOrderId: p.order_id, paymentId: p.id };
      const outcome = await repo.processEvent({ eventId, type, ...ids, amount: p.amount, currency: p.currency, mode,
        ...(isRefund ? { refunded: p.amount_refunded } : { failureCode: code(p.error_code) }) });
      report('webhook', outcome, ids);
      return { outcome };
    },
  };
}
