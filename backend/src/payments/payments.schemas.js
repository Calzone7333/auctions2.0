import { z } from 'zod';

const razorpayId = (prefix) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{6,40}$`), 'Not a valid id.');
const receipt = z.string().regex(/^ahp_[0-9a-f]{32}$/, 'Not a valid order id.');

/** Strict: the browser names a plan and nothing else. An `amount` (or any other field) is refused. */
export const createOrderSchema = z.strictObject({ planId: z.string().regex(/^[a-z0-9-]{1,32}$/, 'Not a valid plan.') });
export const verifySchema = z.strictObject({
  orderId: receipt,
  paymentId: razorpayId('pay'),
  signature: z.string().regex(/^[0-9a-f]{64}$/, 'Not a valid signature.'),
});
export const orderParamSchema = z.strictObject({ id: receipt });

/** The parts of a payment event this app uses; everything else (contact details, card data) is ignored and never stored. */
export const paymentEventSchema = z.object({
  event: z.enum(['payment.captured', 'order.paid', 'payment.failed']),
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: razorpayId('pay'),
        order_id: razorpayId('order'),
        amount: z.number().int().positive(),
        currency: z.string().length(3),
        status: z.string().max(20),
        error_code: z.string().nullish(),
      }),
    }),
    order: z.object({ entity: z.object({ id: razorpayId('order') }) }).optional(),
  }),
});
/** A refund: the payment entity carries the TOTAL refunded so far, so events may arrive twice or out of order. */
export const refundEventSchema = z.object({
  event: z.literal('refund.processed'),
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: razorpayId('pay'),
        order_id: razorpayId('order'),
        amount: z.number().int().positive(),
        amount_refunded: z.number().int().positive(),
        currency: z.string().length(3),
      }),
    }),
  }),
});
export const REFUND_EVENT = 'refund.processed';
export const HANDLED_EVENTS = [...paymentEventSchema.shape.event.options, REFUND_EVENT];
