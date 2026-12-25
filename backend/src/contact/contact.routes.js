import { Router } from 'express';
import cookieParser from 'cookie-parser';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { noStore } from '../middleware/cacheControl.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { validate } from '../middleware/validate.js';
import { requireCsrf } from '../auth/csrf.js';
import { contactSchema, MAX_FORM_AGE_MS, MIN_FILL_MS } from './contact.schemas.js';
import { ok } from '../utils/response.js';

/**
 * Contact enquiries: POST /api/contact, GET /api/contact/status.
 *
 * Nothing is stored. No enquiry table has been approved (the database belongs to another application) and no
 * mailbox delivery is configured, so with the default wiring every valid enquiry gets 503 CONTACT_UNAVAILABLE
 * and the form says plainly that the message was NOT sent. A delivery function can be injected once a channel
 * (e.g. AWS SES to a verified support mailbox) is approved; only its success produces a 200.
 *
 * Spam protection: CSRF + Origin check, rate limit per IP, a honeypot field, a minimum fill time,
 * strict server-side validation (unknown fields rejected, link count capped), body size capped by app.js.
 */
export function createContactRouter({
  corsOrigins = String(process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  deliver = null, // async ({ name, email, phone, subject, message, receivedAt }) => void
  isProd = process.env.NODE_ENV === 'production',
  now = () => Date.now(),
  rateLimitPerHour = isProd ? 5 : 30,
} = {}) {
  const router = Router();
  router.use(cookieParser());
  router.use(noStore);

  router.get('/status', (_req, res) => ok(res, { available: typeof deliver === 'function' }));

  const limiter = createRateLimiter({
    windowMs: 60 * 60_000, limit: rateLimitPerHour, message: 'Too many messages from this connection. Please try again later.',
  });

  router.post('/', limiter, requireCsrf(corsOrigins), validate(contactSchema, 'body'), asyncHandler(async (req, res) => {
    const { website, startedAt, ...enquiry } = req.valid.body;
    const age = now() - startedAt;
    // Bots fill hidden fields and submit instantly. Reject without detail; never pretend it was sent.
    if (website.trim() !== '' || age < MIN_FILL_MS || age > MAX_FORM_AGE_MS) {
      throw new ApiError(400, "Your message couldn't be sent. Reload the page and try again.", undefined, 'SUBMISSION_REJECTED');
    }
    if (typeof deliver !== 'function') {
      throw ApiError.unavailable(
        "The contact form isn't connected to a support mailbox yet, so your message was not sent.",
        'CONTACT_UNAVAILABLE',
      );
    }
    try {
      await deliver({ ...enquiry, receivedAt: new Date(now()).toISOString() });
    } catch {
      throw ApiError.unavailable("We couldn't deliver your message just now, so it was not sent. Please try again later.", 'CONTACT_SEND_FAILED');
    }
    ok(res, { message: 'Thanks. Your message has been sent to the AuctionHub team.' });
  }));

  return router;
}

export default createContactRouter;
