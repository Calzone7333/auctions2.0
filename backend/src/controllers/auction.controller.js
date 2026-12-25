import { ApiError } from '../utils/ApiError.js';
import { ok } from '../utils/response.js';
import * as auctions from '../services/auction.service.js';
import { toPreview } from '../utils/auctionMapper.js';

const cache = (res, seconds) => res.set('Cache-Control', `public, max-age=${seconds}`);

export async function list(req, res) {
  const { items, meta } = await auctions.listAuctions(req.valid.query);
  cache(res, 60);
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
 * The public route returns the full object while the login gate is off, and a preview (toPreview) while it is on.
 */
export function createDetailsController({ getAuction, isGateActive }) {
  const load = async (id) => {
    const item = await getAuction(id);
    if (!item) throw ApiError.notFound('Auction not found');
    return item;
  };
  return {
    async detail(req, res) {
      const [item, gated] = await Promise.all([load(req.valid.params.id), isGateActive()]);
      cache(res, 60); // same answer for every caller: no credentials are read here
      ok(res, gated ? toPreview(item) : { ...item, access: 'full' });
    },
    async full(req, res) {
      const item = await load(req.valid.params.id);
      ok(res, { ...item, access: 'full' }); // Cache-Control: private, no-store is set by the route
    },
  };
}
