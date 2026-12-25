import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { meService } from '@/services/authService';
import { PATHS } from '@/config/site';

/**
 * Saved-auction ids for the signed-in user, shared by every card on the page.
 * Loaded once per sign-in from GET /api/me/saved-auctions/ids; toggles call PUT/DELETE and update on success only.
 */
let store = { userId: null, ids: new Set(), loaded: false, pending: new Set(), error: null };
const listeners = new Set();
const emit = (patch) => { store = { ...store, ...patch }; listeners.forEach((l) => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
let loading = null;

export function useSavedAuctions() {
  const { isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const snap = useSyncExternalStore(subscribe, () => store);

  useEffect(() => {
    if (!isAuthenticated) { if (store.userId) emit({ userId: null, ids: new Set(), loaded: false }); return; }
    if (store.userId === user?.id && (store.loaded || loading)) return;
    emit({ userId: user?.id, loaded: false, ids: new Set() });
    loading = meService.savedIds()
      .then((res) => emit({ ids: new Set((res?.data ?? []).map(Number)), loaded: true, error: null }))
      .catch((error) => emit({ loaded: true, error }))
      .finally(() => { loading = null; });
  }, [isAuthenticated, user?.id]);

  /** Resolves to { ok, saved? , error?, redirected?, skipped? } so callers can give feedback. */
  const toggle = useCallback(async (auctionId) => {
    const id = Number(auctionId);
    if (!isAuthenticated) {
      navigate(`${PATHS.login}?next=${encodeURIComponent(location.pathname + location.search)}`);
      return { ok: false, redirected: true };
    }
    if (store.pending.has(id) || !store.loaded) return { ok: false, skipped: true };
    emit({ pending: new Set(store.pending).add(id), error: null });
    const wasSaved = store.ids.has(id);
    try {
      await (wasSaved ? meService.unsave(id) : meService.save(id));
      const ids = new Set(store.ids);
      if (wasSaved) ids.delete(id); else ids.add(id);
      emit({ ids });
      return { ok: true, saved: !wasSaved };
    } catch (error) {
      emit({ error });
      return { ok: false, error };
    } finally {
      const pending = new Set(store.pending); pending.delete(id);
      emit({ pending });
    }
  }, [isAuthenticated, navigate, location.pathname, location.search]);

  return {
    isSaved: (id) => snap.ids.has(Number(id)),
    isPending: (id) => snap.pending.has(Number(id)),
    toggle,
    error: snap.error,
    count: snap.ids.size,
    signedIn: isAuthenticated,
    ready: !isAuthenticated || snap.loaded,
  };
}
