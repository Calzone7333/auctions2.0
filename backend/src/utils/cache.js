/** Tiny in-process TTL cache with request coalescing (one DB call per key while pending). */
const store = new Map();

export async function cached(key, ttlMs, loader) {
  const hit = store.get(key);
  const now = Date.now();
  if (hit && hit.expires > now) return hit.value;
  const value = loader().catch((e) => {
    store.delete(key);
    throw e;
  });
  store.set(key, { value, expires: now + ttlMs });
  return value;
}

export const clearCache = () => store.clear();

/**
 * Wraps an async function with no arguments so its result is reused for ttlMs.
 * Concurrent callers share one pending call. A rejection is not cached (the next call retries).
 * Used for prerequisite checks so a burst of requests doesn't re-run SHOW GRANTS each time.
 */
export function memoizeTtl(fn, ttlMs) {
  let entry = null; // { value: Promise, expires }
  return () => {
    const now = Date.now();
    if (entry && (entry.expires > now || entry.pending)) return entry.value;
    const e = { pending: true, expires: 0 };
    e.value = Promise.resolve().then(fn).then(
      (v) => { e.pending = false; e.expires = Date.now() + ttlMs; return v; },
      (err) => { if (entry === e) entry = null; throw err; },
    );
    entry = e;
    return e.value;
  };
}
