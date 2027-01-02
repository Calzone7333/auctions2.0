/**
 * TEST or LIVE, and who may use TEST. One place, shared by checkout (payments.config.js) and Premium (auth/auth.config.js),
 * so the two can never disagree. Going live is a settings change only:
 *
 *   PAYMENTS_MODE=test|live         which Razorpay credentials are used; there is no default
 *   PAYMENTS_TEST_APPROVED=true     needed for test mode
 *   PAYMENTS_LIVE_APPROVED=true     needed for live mode (payments.config.js)
 *   PAYMENT_TESTER_IDS=12,15        auctionhub_users.id values (Auctions2.0 members) that may use test checkout and get
 *                                   test Premium. Production: only these accounts. Elsewhere: empty = everyone (a throwaway database).
 *
 * Premium carry-over from AuctionBank is DISABLED (owner decision 31 Dec 2026): Auctions2.0 and AuctionBank memberships
 * are separate, and their account ids overlap, so an AuctionBank `users` row is never matched to an Auctions2.0 member.
 * PREMIUM_VERIFIED_USER_IDS is no longer read for access; if it is set, `premiumVerifiedIgnored` is true (a warning).
 */
const str = (v) => String(v ?? '').trim();
const isTrue = (v) => str(v) === 'true';

/** The shared production database. Only a production process may write to it. */
export const PRODUCTION_DATABASE = 'aquection_db';
/** True when a development process points at the production database: payments, sign-in and registration then stay off. */
export const developmentOnProduction = (e = process.env) => str(e.NODE_ENV) !== 'production' && str(e.DB_NAME).toLowerCase() === PRODUCTION_DATABASE;

/** "12, 15" → { ids: Set(12, 15), invalid: false }. Anything that isn't a positive whole number makes the whole list invalid. */
export function parseUserIds(value) {
  const parts = str(value).split(',').map(str).filter(Boolean);
  const invalid = parts.some((p) => !/^[1-9]\d{0,14}$/.test(p));
  return { ids: new Set(invalid ? [] : parts.map(Number)), invalid };
}

export function readPaymentMode(e = process.env) {
  const isProd = str(e.NODE_ENV) === 'production';
  const mode = ['test', 'live'].includes(str(e.PAYMENTS_MODE)) ? str(e.PAYMENTS_MODE) : null;
  const testers = parseUserIds(e.PAYMENT_TESTER_IDS);
  const testApproved = isTrue(e.PAYMENTS_TEST_APPROVED);
  /** Test checkout is limited to the list in production, and wherever a list is given. */
  const testersOnly = mode === 'test' && (isProd || testers.ids.size > 0 || testers.invalid);
  const isTester = (userId) => mode === 'test' && testApproved && (!testersOnly || testers.ids.has(Number(userId)));
  return {
    isProd, mode, testApproved, testersOnly, testerIds: testers.ids, testerIdsInvalid: testers.invalid,
    /** May this account buy now? Live: everyone. Test: testers. */
    canCheckout: (userId) => mode === 'live' || isTester(userId),
    /** Which orders count as Premium for this account: live always; test only for a tester while the site is in test mode. */
    paidModesFor: (userId) => (isTester(userId) ? ['live', 'test'] : ['live']),
    /** AuctionBank Premium never counts for an Auctions2.0 member (carry-over disabled, 31 Dec 2026). */
    otherPremiumVerified: () => false,
    /** PREMIUM_VERIFIED_USER_IDS is set but ignored: reported so an operator knows it has no effect. */
    premiumVerifiedIgnored: str(e.PREMIUM_VERIFIED_USER_IDS) !== '',
  };
}
