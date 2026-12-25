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

/** Register link that keeps the return destination. */
export const registerPath = (next) => (next ? `${PATHS.register}?next=${encodeURIComponent(next)}` : PATHS.register);
