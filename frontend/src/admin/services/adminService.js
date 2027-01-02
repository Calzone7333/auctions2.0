import { api } from '@/services/api';
import { csrfHeaders } from '@/services/authService';

/** Drops empty values so the strict backend schemas don't see `q=` or `bank=`. */
export const cleanParams = (params = {}) =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null));

/**
 * Codes that mean "this admin session can't continue". AdminRoute subscribes and sends the admin to the
 * login (or the forced password change) as soon as any panel request reports one.
 */
const SESSION_ENDED = new Set(['ADMIN_SESSION_REQUIRED', 'ADMIN_SESSION_EXPIRED', 'ADMIN_DISABLED', 'ADMIN_LOCKED', 'ADMIN_PASSWORD_CHANGE_REQUIRED']);
const listeners = new Set();
/** Subscribe to "the admin session ended" (returns the unsubscribe function). */
export const onAdminSessionEnded = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const watch = (promise) => promise.catch((err) => {
  if (SESSION_ENDED.has(err.code)) listeners.forEach((fn) => fn(err));
  throw err;
});

// The admin session is the HttpOnly `ah_admin` cookie (Path=/api/admin), sent by the browser automatically
// (`withCredentials`). No token is held in JavaScript or stored anywhere in the browser.
let base = '/admin';
const get = (path, params) => watch(api.get(`${base}${path}`, { params: cleanParams(params) }));

/**
 * DEVELOPMENT BUILDS ONLY (`vite` dev server). Asks the backend whether its development preview is on
 * (GET /api/admin/dev/session, backend/src/admin/devPreview.js: localhost, NODE_ENV=development, ADMIN_DEV_PREVIEW=true).
 * When it is, the panel's reads go to /api/admin/dev/* instead of the signed-in /api/admin/*.
 * In a production build `import.meta.env.DEV` is the constant false, so this returns null and the bundler drops the
 * rest: the preview cannot be reached from a production build whatever the server says.
 * → the session envelope { data: { admin, permissions, features: { devPreview: true } } } or null.
 */
export async function probeDevPreview() {
  if (!import.meta.env.DEV) return null;
  try {
    const res = await api.get('/admin/dev/session');
    const on = res?.data?.features?.devPreview === true;
    base = on ? '/admin/dev' : '/admin';
    return on ? res : null;
  } catch {
    base = '/admin';
    return null;
  }
}
const post = async (path, body = {}) => api.post(`/admin/auth${path}`, body, { headers: await csrfHeaders() });

/**
 * Add/Edit (POST/PATCH). Always the signed-in /api/admin, never the development preview (which has no write route and
 * answers 405), with the CSRF header. The server re-checks role, approval switch and writer account on every call.
 */
const write = async (method, path, body) => watch(api[method](`/admin${path}`, body, { headers: await csrfHeaders() }));

/**
 * Independent Admin Panel sign-in: accounts live in `auctionhub_admins`, not the shared `users` table.
 * Contract: backend/docs/admin-auth.md §3. Every POST carries the CSRF header.
 */
export const adminAuthService = {
  /** → { available, waitingFor? } */
  status: () => api.get('/admin/auth/status'),
  /** → { admin:{id,email,fullName,role}, mustChangePassword, expiresAt, absoluteExpiresAt } · 401 when signed out */
  session: () => api.get('/admin/auth/session'),
  /** First Super Admin only. The key comes from the private setup link. → { open } */
  setupStatus: (key) => api.get('/admin/auth/setup', { headers: { 'X-Admin-Setup-Key': key } }),
  /** { fullName, email, password, confirmPassword } → { admin, nextStep: 'LOGIN' } · 403 ADMIN_SETUP_CLOSED once an admin exists */
  setup: async (key, body) => api.post('/admin/auth/setup', body, { headers: { ...(await csrfHeaders()), 'X-Admin-Setup-Key': key } }),
  /** { email, password } → same shape as session, and sets the cookie */
  login: (body) => post('/login', body),
  /** Ends EVERY session of this admin (no per-device records). Never fails from the caller's point of view. */
  logout: () => post('/logout').catch(() => null),
  /** { currentPassword, password, confirmPassword } → same shape as session, with a new cookie */
  changePassword: (body) => post('/change-password', body),
};

/**
 * /api/admin/*: the panel's read-only data. The server reloads the admin from `auctionhub_admins` on each request.
 * Responses are the standard envelope { success, data, meta? }. Contract: backend/docs/admin-panel.md.
 */
export const adminService = {
  /** → { admin, permissions[], features } · 401 · 403 ADMIN_PASSWORD_CHANGE_REQUIRED · 503 ADMIN_UNAVAILABLE / ADMIN_AUTH_UNAVAILABLE */
  session: () => get('/session'),
  dashboard: ({ from, to } = {}) => get('/dashboard', { from, to }),
  auctions: (params) => get('/auctions', params),
  auction: (id) => get(`/auctions/${encodeURIComponent(id)}`),
  banks: (params) => get('/banks', params),
  categories: () => get('/categories'),
  report: (params) => get('/reports', params),
  /** Non-personal counts; available while the user directory is off. */
  userStats: () => get('/users/stats'),
  users: (params) => get('/users', params),
  user: (id) => get(`/users/${encodeURIComponent(id)}`),
  /** 503 ADMIN_NOTIFICATIONS_UNAVAILABLE until a notification store is approved. */
  notifications: () => get('/notifications'),
  settings: () => get('/settings'),

  // Read-only insights (backend/src/admin/admin.insights.js). Counts and non-personal fields only.
  /** Headline figures for the dashboard; each part has { available, ... }. */
  platform: () => get('/platform'),
  /** Auctions2.0 plan status from its own paid orders; AuctionBank's figures separately under `auctionBank`. */
  subscriptions: () => get('/subscriptions'),
  paymentSummary: () => get('/payments/summary'),
  /** Rows without customer name, email, phone or account id; order id cut to its last 4 characters. */
  payments: (params) => get('/payments', params),
  /** Purchases on this site: { live, test } totals; rows with an account id only; Razorpay messages. */
  purchaseSummary: () => get('/purchases/summary'),
  purchases: (params) => get('/purchases', params),
  purchaseEvents: (params) => get('/purchases/events', params),
  mediaSummary: () => get('/media/summary'),
  media: (params) => get('/media', params),
  /** Saved-auction counts and the most-saved auctions; never who saved them. */
  saved: () => get('/saved'),
  blogs: (params) => get('/blogs', params),

  // Edit forms: stored values exactly as they are, plus the version used for the edit-conflict check.
  /** → { id, propertyId, version, createdAt, updatedAt, values: { title, bankName, … }, images[], notices[] } */
  auctionRecord: (id) => get(`/auctions/${encodeURIComponent(id)}/record`),
  /** → { id, version, createdAt, readTime, values: { title, content, isFeatured, author, category, excerpt, imageUrl } } */
  blog: (id) => get(`/blogs/${encodeURIComponent(id)}`),

  // Add and Edit. There is no delete method: the API has no delete route.
  createAuction: (values) => write('post', '/auctions', values),
  /** → { record, changed[] } · 409 ADMIN_EDIT_CONFLICT when someone saved first */
  updateAuction: (id, version, changes) => write('patch', `/auctions/${encodeURIComponent(id)}`, { version, changes }),
  /** kind: 'images' | 'notices' */
  addMedia: (id, kind, url) => write('post', `/auctions/${encodeURIComponent(id)}/${kind}`, { url }),
  /**
   * Upload a photo ('images') or sale notice ('notices') file → { data: { url: '/uploads/<uuid>.<ext>', name, type, size } }.
   * The raw file is the body, with its type as Content-Type (backend/src/admin/admin.upload.js checks the real contents).
   * Storing a file links it to nothing: save the returned url with createAuction/updateAuction/addMedia/updateMedia.
   */
  uploadMedia: async (kind, file, { type, onProgress } = {}) => watch(api.post(`/admin/uploads/${kind}`, file, {
    headers: { ...(await csrfHeaders()), 'Content-Type': type ?? file.type },
    timeout: 120_000,
    onUploadProgress: onProgress ? (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)) : undefined,
  })),
  updateMedia: (id, kind, from, to) => write('patch', `/auctions/${encodeURIComponent(id)}/${kind}`, { from, to }),
  createBlog: (values) => write('post', '/blogs', values),
  updateBlog: (id, version, changes) => write('patch', `/blogs/${encodeURIComponent(id)}`, { version, changes }),

  // Pricing plans (auctionhub_pricing_plans). Any admin may view; only SUPER_ADMIN may save (permission pricing:write).
  /** → { configured, plans: [{ id, slug, name, description, priceInr, durationMonths, features[], badge, sortOrder, enabled, visible, version, updatedAt }] } */
  pricingPlans: () => get('/pricing/plans'),
  /** { slug, name, priceInr, durationMonths, description?, features?, badge?, sortOrder?, enabled?, visible? } → plan · 409 ADMIN_DUPLICATE_PLAN */
  createPricingPlan: (values) => write('post', '/pricing/plans', values),
  /** Partial edit → plan + changed[] · 409 ADMIN_EDIT_CONFLICT when someone saved first */
  updatePricingPlan: (id, version, changes) => write('patch', `/pricing/plans/${encodeURIComponent(id)}`, { version, ...changes }),

  // Admin accounts (auctionhub_admins). SUPER_ADMIN only on the server (403 SUPER_ADMIN_REQUIRED otherwise); changes also
  // need ADMIN_MANAGEMENT_APPROVED (503 ADMIN_MANAGEMENT_DISABLED). Always the signed-in API, never the dev preview.
  /** → [{ id, email, fullName, role, status, mustChangePassword, locked, lastLoginAt, createdAt, createdBy, disabledAt, disabledReason }] */
  admins: () => watch(api.get('/admin/admins')),
  /** { fullName, email, role: 'ADMIN'|'VIEWER', activate } → { admin, temporaryPassword } (shown once) · 409 ADMIN_EMAIL_TAKEN */
  createAdmin: (values) => write('post', '/admins', values),
  /** role: 'ADMIN'|'VIEWER' → { id, role, changed } */
  setAdminRole: (id, role) => write('patch', `/admins/${encodeURIComponent(id)}/role`, { role }),
  /** status: 'ACTIVE'|'DISABLED', reason?: offboarded|security|inactive|other → { id, status, changed } */
  setAdminStatus: (id, status, reason) => write('patch', `/admins/${encodeURIComponent(id)}/status`, reason ? { status, reason } : { status }),
};
