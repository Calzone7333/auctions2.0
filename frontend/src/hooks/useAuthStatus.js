import { useAsync } from './useAsync';
import { authService } from '@/services/authService';

let cache = null; // { at, promise }
const TTL = 30_000;

/** Tests only: forget the cached status. */
export const resetAuthStatusCache = () => { cache = null; };

/**
 * Fail-closed reading of one feature in the status ('registration', 'signIn', ...):
 * 'available' only when the server said available === true; 'checking' while loading; 'unavailable' when the server
 * said false; 'error' for anything else (request failed, malformed answer). Forms are enabled only for 'available'.
 */
export function featureAvailability(status, key, loading) {
  const available = status?.[key]?.available;
  if (typeof available === 'boolean') return available ? 'available' : 'unavailable';
  return loading ? 'checking' : 'error';
}

export const SIGN_IN_STATUS_ERROR_MESSAGE = 'Unable to check sign-in availability. Please try again.';

/**
 * GET /api/auth/status: which account features are switched on.
 * Returns { loading, error, status: { registration, signIn, passwordReset } | null, reload }.
 */
export function useAuthStatus() {
  const r = useAsync(() => {
    if (!cache || Date.now() - cache.at > TTL) {
      cache = { at: Date.now(), promise: authService.status().then((res) => res.data).catch((e) => { cache = null; throw e; }) };
    }
    return cache.promise;
  }, []);
  return { loading: r.loading, error: r.error, status: r.data, reload: () => { cache = null; r.reload(); } };
}
