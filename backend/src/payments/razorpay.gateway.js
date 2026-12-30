import Razorpay from 'razorpay';
import razorpayUtils from 'razorpay/dist/utils/razorpay-utils.js';

const { validatePaymentVerification, validateWebhookSignature } = razorpayUtils;
const TIMEOUT_MS = 8_000;

/** The SDK's errors can carry request details. Only the status and Razorpay's error code ever leave this file. */
const safeError = (e) => Object.assign(new Error('Razorpay request failed'), {
  code: 'RAZORPAY_ERROR', providerStatus: Number(e?.statusCode) || null, providerCode: String(e?.error?.code ?? 'NO_RESPONSE').replace(/[^A-Z0-9_]/gi, '').slice(0, 64),
});

/** The official Razorpay SDK behind the calls this app needs. Signature checks are the SDK's (constant-time). */
export function createRazorpayGateway({ keyId, keySecret, webhookSecret }, { baseURL } = {}) {
  let client;
  const api = () => {
    if (!client) {
      client = new Razorpay({ key_id: keyId, key_secret: keySecret });
      client.api.rq.defaults.timeout = TIMEOUT_MS; // the SDK sets none
      if (baseURL) client.api.rq.defaults.baseURL = baseURL; // tests only: a local stand-in server
    }
    return client;
  };
  const call = async (fn) => { try { return await fn(api()); } catch (e) { throw safeError(e); } };
  return {
    createOrder: ({ amount, currency, receipt, notes }) => call((r) => r.orders.create({ amount, currency, receipt, notes })),
    fetchPayment: (id) => call((r) => r.payments.fetch(id)),
    /** Every attempt made on one order (reconciliation). → [payment] */
    fetchOrderPayments: async (orderId) => (await call((r) => r.orders.fetchPayments(orderId)))?.items ?? [],
    /** Checkout signature: HMAC of "<OUR stored order id>|<payment id>" with the Key Secret. */
    verifyPaymentSignature: ({ razorpayOrderId, paymentId, signature }) => validatePaymentVerification({ order_id: razorpayOrderId, payment_id: paymentId }, signature, keySecret),
    /** Webhook signature: HMAC of the untouched body with the separate Webhook Secret. */
    verifyWebhookSignature: (rawBody, signature) => validateWebhookSignature(rawBody, signature, webhookSecret),
  };
}
