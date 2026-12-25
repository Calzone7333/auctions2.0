import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filter, sort and page state kept in the URL, so a filtered view can be bookmarked, shared and survives reload.
 *
 *   const [state, update, reset] = useUrlState({ page: '1', q: '', status: 'all' });
 *   update({ status: 'upcoming' })            // any change other than `page` resets page to 1
 *
 * Values are strings (as in the URL). Values equal to their default are left out of the URL.
 */
export function useUrlState(defaults) {
  const [params, setParams] = useSearchParams();
  const key = JSON.stringify(defaults);

  const state = useMemo(() => {
    const d = JSON.parse(key);
    return Object.fromEntries(Object.keys(d).map((k) => [k, params.get(k) ?? d[k]]));
  }, [params, key]);

  const update = useCallback((patch) => {
    setParams((prev) => {
      const d = JSON.parse(key);
      const next = new URLSearchParams(prev);
      const merged = { ...Object.fromEntries(Object.keys(d).map((k) => [k, prev.get(k) ?? d[k]])), ...patch };
      if (!('page' in patch) && 'page' in d) merged.page = d.page;
      for (const [k, v] of Object.entries(merged)) {
        if (v == null || v === '' || String(v) === String(d[k] ?? '')) next.delete(k); else next.set(k, String(v));
      }
      return next;
    }, { replace: true });
  }, [key, setParams]);

  const reset = useCallback(() => setParams(new URLSearchParams(), { replace: true }), [setParams]);
  return [state, update, reset];
}
