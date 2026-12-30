import { ApiError } from '../utils/ApiError.js';

/** After requireAuth. req.user was reloaded from the database, so an ended or refunded plan stops at the next request. */
export const requirePremium = (required) => (req, _res, next) => (!required || req.user?.accountType === 'PREMIUM'
  ? next()
  : next(ApiError.forbidden('This is part of Premium. Choose a plan to see it.', 'PREMIUM_REQUIRED')));
