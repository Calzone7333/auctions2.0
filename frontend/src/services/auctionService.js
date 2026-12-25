import { api } from './api';
import { withAuth } from './authService';

// Public, read-only auction endpoints (backend/src/routes/auction.routes.js).
// Responses: { success, data, meta? }. The api client already unwraps to that envelope.

/** Only these query keys are accepted by GET /api/auctions (unknown keys → 400). */
export const LIST_PARAMS = ['page', 'limit', 'q', 'status', 'category', 'city', 'bank', 'minPrice', 'maxPrice', 'from', 'to', 'possession', 'sort'];

const clean = (params = {}) =>
  Object.fromEntries(Object.entries(params).filter(([k, v]) => LIST_PARAMS.includes(k) && v !== '' && v != null));

export const auctionService = {
  /** → { data: Auction[], meta: { page, limit, total, totalPages, sort, status } } */
  list: (params) => api.get('/auctions', { params: clean(params) }),
  /** → { data: Auction[] }: soonest upcoming auctions with a reserve price */
  featured: (limit = 6) => api.get('/auctions/featured', { params: { limit } }),
  /** → { data: { activeListings, upcomingAuctions, next7Days, cities, banks, categories[] } } */
  stats: () => api.get('/auctions/stats'),
  /** → { data: { cities[], banks[], categories[], possession[] } } each { value, label, count } */
  filters: () => api.get('/auctions/filters'),
  /** id or property_id → { data: AuctionDetail } */
  getById: (id) => api.get(`/auctions/${encodeURIComponent(id)}`),
  /** Signed-in only: full details when the public endpoint answers access:"preview" (login-gated details). */
  getFull: (id) => withAuth((headers) => api.get(`/auctions/${encodeURIComponent(id)}/full`, { headers })),
};
