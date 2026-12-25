import { useAsync } from '@/hooks/useAsync';

/**
 * Loads an admin endpoint and keeps the envelope's data and meta apart.
 *   const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.banks(params), [JSON.stringify(params)]);
 * Builds on the shared useAsync (stale results ignored, reload() for "Try again" / "Refresh").
 */
export function useAdminQuery(fn, deps = []) {
  const { data: res, error, loading, reload } = useAsync(fn, deps);
  return { data: res?.data ?? null, meta: res?.meta ?? null, error, loading, reload };
}
