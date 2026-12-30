import { ApiError } from '../utils/ApiError.js';
import { ok } from '../utils/response.js';
import * as auctions from '../services/auction.service.js';
import { withSignedNotices } from '../media/signedUploads.js';
import { env } from '../config/env.js';
import { hidePastInfo, toPremiumPreview, toPreview } from '../utils/auctionMapper.js';

const cache = (res, seconds) => res.set('Cache-Control', `public, max-age=${seconds}`);

/** Lists are free; a finished auction's price and dates are Premium while PREMIUM_ACCESS_REQUIRED is on. */
const publicCard = (c) => (env.premiumAccessRequired ? hidePastInfo(c) : c);

export async function list(req, res) {
  const { items, meta } = await auctions.listAuctions(req.valid.query);
  cache(res, 60);
  ok(res, items.map(publicCard), meta);
}

/** The same list for Premium members, with past auctions' prices and dates. The route checks Premium. */
export async function memberList(req, res) {
  const { items, meta } = await auctions.listAuctions(req.valid.query, { member: true });
  ok(res, items, meta);
}

export async function featured(req, res) {
  cache(res, 120);
  ok(res, await auctions.getFeatured(req.valid.query.limit));
}

export async function stats(_req, res) {
  cache(res, 300);
  ok(res, await auctions.getStats());
}

export async function filters(_req, res) {
  cache(res, 300);
  ok(res, await auctions.getPublicFilters());
}

/**
 * GET /:id (public) and GET /:id/full (signed in). Both return the same 404 body for an unknown id.
 * The public route returns the full object while the gates are off, a preview (toPreview) while the login gate is on,
 * and a Premium preview while Premium is required. Premium never falls back to the full object.
 */
export function createDetailsController({ getAuction, isGateActive, premiumRequired = env.premiumAccessRequired }) {
  const load = async (id) => {
    const item = await getAuction(id);
    if (!item) throw ApiError.notFound('Auction not found');
    return item;
  };
  return {
    async detail(req, res) {
      const [item, gated] = await Promise.all([load(req.valid.params.id), isGateActive()]);
      cache(res, 60); // same answer for every caller: no credentials are read here
      ok(res, premiumRequired ? toPremiumPreview(item) : gated ? toPreview(item) : { ...item, access: 'full' });
    },
    async full(req, res) {
      const item = await load(req.valid.params.id);
      // The route has checked the session and Premium, so the notice links may be signed now.
      ok(res, { ...withSignedNotices(item, { required: premiumRequired }), access: 'full' }); // Cache-Control: private, no-store is set by the route
    },
  };
}
