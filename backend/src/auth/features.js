import { ApiError } from '../utils/ApiError.js';

/**
 * Account changes: profile edit, password change, password reset, and adding/removing saved auctions.
 *
 * OFF (decision 25 Dec 2026). Until separately approved, sign-in and registration must not modify any EXISTING
 * row in the shared `users` or `user_saved_auctions` tables. Registration only INSERTs new rows; sign-in only reads
 * `users` and writes AuctionHub's own `auctionhub_refresh_tokens`.
 *
 * Deliberately NOT an environment variable, so it can't be switched on by configuration. Turning it on needs a code
 * change, plus wider MySQL grants that the prerequisite check (authGrants.js) currently refuses. The router option
 * `accountChangesEnabled` exists only so tests can keep covering the dormant code.
 */
export const ACCOUNT_CHANGES_ENABLED = false;

export const ACCOUNT_CHANGES_UNAVAILABLE_MESSAGE =
  "This account change isn't available yet. Profile editing, password changes, password reset and saving properties will be turned on after approval.";

/** Express middleware: 503 ACCOUNT_CHANGES_UNAVAILABLE unless enabled. Runs before validation, so nothing is read or written. */
export const requireAccountChanges = (enabled = ACCOUNT_CHANGES_ENABLED) => (_req, _res, next) => (
  enabled ? next() : next(ApiError.unavailable(ACCOUNT_CHANGES_UNAVAILABLE_MESSAGE, 'ACCOUNT_CHANGES_UNAVAILABLE'))
);
