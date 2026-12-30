import { api } from './api';
import { withAuth } from './authService';

// Public, read-only auction endpoints (backend/src/routes/auction.routes.js).
// Responses: { success, data, meta? }. The api client already unwraps to that envelope.

/** Only these query keys are accepted by GET /api/auctions (unknown keys → 400). */
export const LIST_PARAMS = ['page', 'limit', 'q', 'status', 'category', 'city', 'bank', 'minPrice', 'maxPrice', 'from', 'to', 'possession', 'subtype', 'sort'];

const clean = (params = {}) =>
  Object.fromEntries(Object.entries(params).filter(([k, v]) => LIST_PARAMS.includes(k) && v !== '' && v != null));

export const auctionService = {
  /** → { data: Auction[], meta: { page, limit, total, totalPages, sort, status } } */
  list: (params) => api.get('/auctions', { params: clean(params) }),
  /** The same list for Premium members, with past auctions' prices and dates. Used when `list` marks items pastLocked. */
  members: (params) => withAuth((headers) => api.get('/auctions/members', { params: clean(params), headers })),
  /** → { data: Auction[] }: soonest upcoming auctions with a reserve price */
  featured: (limit = 6) => api.get('/auctions/featured', { params: { limit } }),
  /** → { data: { activeListings, upcomingAuctions, next7Days, cities, banks, categories[] } } */
  stats: () => api.get('/auctions/stats'),
  /** → { data: { cities[], banks[], categories[], possession[] } } each { value, label, count } */
  filters: () => api.get('/auctions/filters'),
  /**
   * Counts for the current listing query → { data: { residentialSubtypes?: [{ value, label, count }], … } }.
   * Paging, order and the subtype itself don't change the counts, so they are not sent.
   */
  facets: (params = {}) => {
    const { page, limit, sort, subtype, ...rest } = params; // eslint-disable-line no-unused-vars
    return api.get('/catalog/facets', { params: clean(rest) });
  },
  /** id or property_id → { data: AuctionDetail } */
  getById: (id) => api.get(`/auctions/${encodeURIComponent(id)}`),
  /** Signed-in only: full details when the public endpoint answers access:"preview" (login-gated or Premium details). */
  getFull: (id) => withAuth((headers) => api.get(`/auctions/${encodeURIComponent(id)}/full`, { headers })),
};
