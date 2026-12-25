import { rateLimit } from 'express-rate-limit';
import { ApiError } from '../utils/ApiError.js';

/**
 * One way to build a rate limiter. Every limit answers the same way:
 * 429 { success: false, code: 'RATE_LIMITED', message } through the central error handler,
 * plus the standard RateLimit headers (draft-8). keyGenerator is optional (default: client IP).
 */
export function createRateLimiter({ windowMs, limit, message, keyGenerator }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (_req, _res, next) => next(ApiError.tooMany(message)),
  });
}
