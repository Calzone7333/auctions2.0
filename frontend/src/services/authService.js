import { api } from './api';

const CSRF_COOKIE = 'ah_csrf';
/** Non-secret hint that this browser has a sign-in, so anonymous visitors don't call /auth/refresh on every load. */
const SIGNED_IN_HINT = 'ah_signed_in';

const readCookie = (name) =>
  document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

/**
 * Double-submit CSRF token (backend/docs/auth-architecture.md §6.2).
 * GET /auth/csrf sets the `ah_csrf` cookie; the value is echoed in X-CSRF-Token.
 */
export async function csrfHeaders() {
  let token = readCookie(CSRF_COOKIE);
  if (!token) {
    try {
      const res = await api.get('/auth/csrf');
      token = res?.data?.csrfToken ?? readCookie(CSRF_COOKIE);
    } catch {
      token = undefined;
    }
  }
  return token ? { 'X-CSRF-Token': decodeURIComponent(token) } : {};
}

// ---- Access token: memory only (never localStorage) --------------------------------------------
let accessToken = null;
let onSessionChange = () => {};
export const tokenStore = {
  get: () => accessToken,
  set(session) {
    accessToken = session?.accessToken ?? null;
    try {
      if (accessToken) localStorage.setItem(SIGNED_IN_HINT, '1'); else localStorage.removeItem(SIGNED_IN_HINT);
    } catch { /* storage blocked: the hint is only an optimisation */ }
    onSessionChange(session ?? null);
  },
  hasHint: () => { try { return localStorage.getItem(SIGNED_IN_HINT) === '1'; } catch { return true; } },
  subscribe(fn) { onSessionChange = fn; },
};

const post = async (url, body) => api.post(url, body, { headers: await csrfHeaders() });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let refreshing = null;
/** POST /auth/refresh, shared by concurrent callers. REFRESH_RACE (another tab rotated first) → retry once. */
export function refreshSession() {
  refreshing ??= (async () => {
    try {
      const res = await post('/auth/refresh').catch(async (e) => {
        if (e.code !== 'REFRESH_RACE') throw e;
        await sleep(300);
        return post('/auth/refresh');
      });
      tokenStore.set(res.data);
      return res.data;
    } catch (e) {
      if (e.status === 401) tokenStore.set(null);
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * Calls a signed-in endpoint with the Bearer token. On 401 TOKEN_EXPIRED it refreshes once and retries.
 * `fn(headers)` performs the request.
 */
export async function withAuth(fn, { csrf = false } = {}) {
  const headers = async () => ({ ...(csrf ? await csrfHeaders() : {}), ...(tokenStore.get() ? { Authorization: `Bearer ${tokenStore.get()}` } : {}) });
  if (!tokenStore.get()) {
    const err = Object.assign(new Error('Please sign in to continue.'), { status: 401, code: 'UNAUTHORIZED' });
    throw err;
  }
  try {
    return await fn(await headers());
  } catch (e) {
    if (e.status !== 401 || e.code !== 'TOKEN_EXPIRED') {
      if (e.status === 401) tokenStore.set(null);
      throw e;
    }
    await refreshSession();
    return fn(await headers());
  }
}

// Endpoint contract: backend/docs/auth-architecture.md §3 and §8.
export const authService = {
  /** GET /auth/status → { registration, signIn, passwordReset } each { available, waitingFor? } */
  status: () => api.get('/auth/status'),
  /** GET /auth/captcha → { id, image (data: URL), expiresInSeconds }. One picture per try. */
  captcha: () => api.get('/auth/captcha'),
  /**
   * POST /api/auth/register { fullName, email, password, confirmPassword, captchaId, captchaAnswer }
   * → 201 { message, nextStep: 'LOGIN', email }. No session and no email code; the member can log in at once.
   */
  register: (payload) => post('/auth/register', payload),
  // Optional email verification (needs SMTP on the server). No page links to it; login never requires it.
  /** POST /api/auth/verify-email { email, code } → { message, nextStep: 'LOGIN', email } */
  verifyEmail: (payload) => post('/auth/verify-email', payload),
  /** POST /api/auth/resend-verification { email, captchaId, captchaAnswer } → the same message whatever the email. */
  resendVerification: (payload) => post('/auth/resend-verification', payload),
  /** POST /auth/login → { accessToken, expiresIn, user }; refresh cookie set by the server */
  async login(payload) {
    const res = await post('/auth/login', payload);
    tokenStore.set(res.data);
    return res.data;
  },
  async logout() {
    try { await post('/auth/logout'); } finally { tokenStore.set(null); }
  },
  forgotPassword: (email) => post('/auth/forgot-password', { email }),
  validateResetToken: (token) => post('/auth/reset-password/validate', { token }),
  resetPassword: (payload) => post('/auth/reset-password', payload),
};

/** /api/me/*: the signed-in user's own data. */
export const meService = {
  profile: () => withAuth((headers) => api.get('/me/profile', { headers })),
  updateProfile: (body) => withAuth((headers) => api.patch('/me/profile', body, { headers }), { csrf: true }),
  changePassword: (body) => withAuth((headers) => api.post('/me/password', body, { headers }), { csrf: true }),
  sessions: () => withAuth((headers) => api.get('/me/sessions', { headers })),
  revokeSession: (id) => withAuth((headers) => api.delete(`/me/sessions/${encodeURIComponent(id)}`, { headers }), { csrf: true }),
  revokeAll: () => withAuth((headers) => api.post('/me/sessions/revoke-all', null, { headers }), { csrf: true }),
  savedIds: () => withAuth((headers) => api.get('/me/saved-auctions/ids', { headers })),
  saved: ({ page = 1, limit = 12 } = {}) => withAuth((headers) => api.get('/me/saved-auctions', { headers, params: { page, limit } })),
  save: (id) => withAuth((headers) => api.put(`/me/saved-auctions/${id}`, null, { headers }), { csrf: true }),
  unsave: (id) => withAuth((headers) => api.delete(`/me/saved-auctions/${id}`, { headers }), { csrf: true }),
  kyc: () => withAuth((headers) => api.get('/me/kyc', { headers })),
};

/** POST /api/contact (see backend/src/contact/contact.routes.js). */
export const contactService = {
  status: () => api.get('/contact/status'),
  send: (body) => post('/contact', body),
};
