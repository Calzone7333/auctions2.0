import { PATHS } from '@/config/site';

/** sessionStorage key: the page to return to after registering (Login reads it when there's no ?next=). */
export const RETURN_KEY = 'ah_return_to';

/** A same-site path (no protocol-relative or backslash tricks), or null. Prevents open redirects. */
export const safeNextParam = (v) => (typeof v === 'string' && /^\/(?!\/)[^\s\\]*$/.test(v) ? v : null);

/** Post-login destination: a safe ?next=, else the dashboard. */
export const safeNext = (v) => safeNextParam(v) ?? PATHS.dashboard;

export const storedReturn = () => { try { return sessionStorage.getItem(RETURN_KEY); } catch { return null; } };
export const rememberReturn = (path) => { try { sessionStorage.setItem(RETURN_KEY, path); } catch { /* storage blocked */ } };
export const clearReturn = () => { try { sessionStorage.removeItem(RETURN_KEY); } catch { /* storage blocked */ } };

/**
 * Where to send someone to log in. `next` stays in the URL (it's only a path); the email travels in
 * router state, so it never lands in the address bar, browser-history search or server logs.
 * Returns { to, state } for navigate(to, { state }) or <Link to={to} state={state}>.
 *   registered: true → Login shows "Account created" above the form.
 */
export function loginLocation({ next, email, registered = false } = {}) {
  const to = { pathname: PATHS.login, search: next ? `?next=${encodeURIComponent(next)}` : '' };
  const state = email || registered ? { prefillEmail: email || undefined, registered } : undefined;
  return { to, state };
}

/**
 * The auction someone was reading when they went to buy Premium, so the payment result can take them back to it.
 * Kept for the tab only (sessionStorage); it holds the page's address and title, nothing locked.
 */
export const UNLOCK_KEY = 'ah_unlock_auction';
export const rememberAuction = (path, title) => { try { sessionStorage.setItem(UNLOCK_KEY, JSON.stringify({ path, title })); } catch { /* storage blocked */ } };
export const clearAuction = () => { try { sessionStorage.removeItem(UNLOCK_KEY); } catch { /* storage blocked */ } };
/** → { path, title } or null. Only an auction page of this site is accepted. */
export function rememberedAuction() {
  try {
    const v = JSON.parse(sessionStorage.getItem(UNLOCK_KEY));
    return v && safeNextParam(v.path) && /^[A-Za-z0-9_-]{1,64}$/.test(v.path.slice(PATHS.property('').length)) && v.path.startsWith(PATHS.property('')) ? { path: v.path, title: typeof v.title === 'string' ? v.title.slice(0, 200) : '' } : null;
  } catch { return null; }
}

/** Register link that keeps the return destination. */
export const registerPath = (next) => (next ? `${PATHS.register}?next=${encodeURIComponent(next)}` : PATHS.register);
