import { useAsync } from './useAsync';
import { auctionService } from '@/services/auctionService';

// One request per 5 minutes for the whole site: header-free pages, hubs and the homepage share it.
let cache = null;
const TTL = 5 * 60_000;
export function loadStats() {
  if (!cache || Date.now() - cache.at > TTL) {
    const promise = auctionService.stats().catch((e) => { cache = null; throw e; });
    cache = { at: Date.now(), promise };
  }
  return cache.promise;
}
/** Test helper. */
export const resetStatsCache = () => { cache = null; };

/** GET /api/auctions/stats, shared: { data, loading, error, reload }. `stats` is the payload. */
export function useAuctionStats() {
  const r = useAsync(() => loadStats(), []);
  return { ...r, stats: r.data?.data ?? null, reload: () => { cache = null; r.reload(); } };
}
