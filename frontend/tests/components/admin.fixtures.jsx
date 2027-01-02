// Shared, controlled fixtures for the admin panel component tests (not a test file itself).
// The accounts and figures here exist only in tests: no real admin account, no live statistics.
// This module imports NO application code, so vi.mock factories can load it without circular imports:
//   vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);
//
// Two separate sign-ins are modelled, as in the app:
//   auth.session : the PUBLIC site's session (users table). It never opens the admin panel.
//   auth.admin   : the ADMIN session (HttpOnly ah_admin cookie → auctionhub_admins), seen only through the server's answers.
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

export const ADMIN = { id: 1, fullName: 'Test Admin', email: 'admin@example.test', role: 'SUPER_ADMIN' };
export const USER = { id: 2, fullName: 'Test User', email: 'user@example.test', role: 'USER', accountType: 'FREE' };
export const PASSWORD = 'Harbour-Lights-2027';
export const err = (status, code, message = 'error') => Object.assign(new Error(message), { status, code });

export const auth = { session: null, onChange: () => {}, admin: null, permissions: ['admin:read', 'users:read'], writes: false, pricingWrites: false, uploads: false };
/** Turns saving on, as the server would for an ADMIN/SUPER_ADMIN with ADMIN_WRITES_APPROVED and a ready writer account. */
export const allowWrites = (on = true) => { auth.writes = on; };
/** Turns pricing-plan saving on, as the server would with ADMIN_PRICING_WRITES_APPROVED and a ready writer account. */
export const allowPricingWrites = (on = true) => { auth.pricingWrites = on; };
/** Turns file uploads on, as the server would with saving allowed and ADMIN_UPLOADS_DIR set (needs allowWrites too). */
export const allowUploads = (on = true) => { auth.uploads = on; };
/** Public-site sign-in (users table). Has no effect on the admin panel. */
export const signedInAs = (user) => { auth.session = user ? { accessToken: 'test-token', user } : null; };
/** Admin sign-in (the server would have set the ah_admin cookie). */
export const adminSignedIn = (admin = ADMIN, { mustChangePassword = false } = {}) => { auth.admin = admin ? { admin, mustChangePassword } : null; };
/** Signs the admin in and sets what /api/admin/session grants. Without 'users:read' the user directory is off. */
export const adminSession = (permissions = ['admin:read', 'users:read']) => { auth.permissions = permissions; if (!auth.admin) adminSignedIn(); };

// ---- module mocks -------------------------------------------------------------------------------
export const authServiceModule = {
  authService: { status: vi.fn(), login: vi.fn(), logout: vi.fn(), register: vi.fn() },
  tokenStore: {
    get: () => auth.session?.accessToken ?? null,
    set: () => {},
    hasHint: () => Boolean(auth.session),
    subscribe: (fn) => { auth.onChange = fn; },
  },
  refreshSession: vi.fn(),
  withAuth: vi.fn(),
  csrfHeaders: vi.fn(async () => ({})),
  meService: { sessions: vi.fn(), revokeAll: vi.fn(), changePassword: vi.fn() },
  contactService: {},
};

export const auctionServiceModule = { auctionService: { filters: vi.fn() }, LIST_PARAMS: [] };

const sessionEndedListeners = new Set();
/** What a panel request reporting "session ended" does in the app (adminService's watch → AdminRoute). */
export const endAdminSession = (e) => { auth.admin = null; sessionEndedListeners.forEach((fn) => fn(e)); };

export const adminServiceModule = {
  cleanParams: (p) => p,
  onAdminSessionEnded: (fn) => { sessionEndedListeners.add(fn); return () => sessionEndedListeners.delete(fn); },
  /** Development preview probe: null (preview off) unless a test sets it, e.g. probeDevPreview.mockResolvedValue(devPreviewSession()). */
  probeDevPreview: vi.fn(async () => null),
  adminAuthService: Object.fromEntries(['status', 'session', 'login', 'logout', 'changePassword', 'setupStatus', 'setup'].map((k) => [k, vi.fn()])),
  adminService: Object.fromEntries(
    ['session', 'dashboard', 'auctions', 'auction', 'banks', 'categories', 'report', 'userStats', 'users', 'user', 'notifications', 'settings',
      'platform', 'subscriptions', 'paymentSummary', 'payments', 'purchaseSummary', 'purchases', 'purchaseEvents', 'mediaSummary', 'media', 'saved', 'blogs',
      'auctionRecord', 'blog', 'createAuction', 'updateAuction', 'addMedia', 'updateMedia', 'uploadMedia', 'createBlog', 'updateBlog',
      'admins', 'createAdmin', 'setAdminRole', 'setAdminStatus']
      .map((k) => [k, vi.fn()]),
  ),
};

// ---- data builders (shapes match backend/docs/admin-panel.md and admin-auth.md) ------------------
export const auctionRow = (over = {}) => ({
  id: 101, propertyId: 'PROP101', title: 'Flat in Tambaram', category: { slug: 'apartments', name: 'Apartments & Flats' }, bankName: 'SBI', city: 'Chennai',
  reservePrice: 2500000, emdAmount: 250000, auctionDate: '2027-01-10T11:00:00+05:30', status: 'upcoming', listed: true,
  updatedAt: '2026-12-09T10:00:00+05:30', ...over,
});

export const auctionDetail = (over = {}) => ({
  ...auctionRow(), propertyType: 'Flat', area: '1200 Sqft', locality: 'Tambaram', location: 'Plot 4, Main Road', possession: 'physical',
  description: 'Two-bedroom flat.', bidIncrement: 10000, gallery: [], documents: [{ url: 'https://media.test/n.pdf', type: 'pdf' }],
  bankContactDetails: 'Branch office', createdAt: '2026-12-01T10:00:00+05:30', ...over,
});

export const page = (data, total = data.length, extra = {}) => ({
  data, meta: { page: 1, limit: 25, total, totalPages: Math.max(1, Math.ceil(total / 25)), ...extra },
});

export const userStats = (over = {}) => ({ available: true, total: 16, admins: 7, premium: 2, blocked: 0, newLast30Days: 1, registrations: [{ month: '2026-12', count: 1 }], ...over });

export const dashboardData = (over = {}) => ({
  data: {
    range: { from: null, to: null },
    totals: { auctions: 11588, inactive: 1, upcoming: 120, live: 0, completed: 10824, dateTbc: 644, banks: 155, withoutBank: 5667, categories: 8, categoriesTotal: 10 },
    statusDistribution: [{ key: 'upcoming', label: 'Upcoming', count: 120 }, { key: 'closed', label: 'Completed', count: 10824 }],
    topBanks: [{ key: 'Canara Bank', label: 'Canara Bank', total: 1087, upcoming: 12 }],
    topCities: [{ key: 'Chennai', label: 'Chennai', total: 3449, upcoming: 40 }],
    trend: { range: { from: '2026-01-01', to: '2027-02-28' }, months: [{ month: '2026-11', total: 30, upcoming: 0, completed: 30 }, { month: '2026-12', total: 40, upcoming: 20, completed: 20 }] },
    recentActivity: [auctionRow()],
    users: { available: false, reason: 'user counts could not be loaded' },
    generatedAt: '2026-12-25T06:00:00.000Z',
    ...over,
  },
});

export const bankRow = (over = {}) => ({ key: 'Canara Bank', label: 'Canara Bank', total: 1087, upcoming: 12, live: 0, completed: 1000, tbc: 75, inactive: 0, reserveTotal: 1e9, nextAuction: '2027-01-05T11:00:00+05:30', ...over });

export const categoryRow = (over = {}) => ({ slug: 'land', name: 'Land & Plots', total: 1857, upcoming: 26, live: 0, completed: 1800, tbc: 31, reserveTotal: 5e9, propertyTypes: 12, topPropertyTypes: [{ type: 'Vacant site', count: 300 }], ...over });

export const reportData = (groupBy = 'status') => ({
  data: {
    groupBy, range: { from: null, to: null },
    rows: [{ key: 'upcoming', label: 'Upcoming', total: 120, upcoming: 120, live: 0, completed: 0, tbc: 0, inactive: 0, reserveTotal: 1e9 }],
    unassigned: null,
    totals: { key: 'total', total: 120, upcoming: 120, live: 0, completed: 0, tbc: 0, inactive: 0, reserveTotal: 1e9 },
    generatedAt: '2026-12-25T06:00:00.000Z',
  },
});

export const settingsData = () => ({
  data: {
    adminPanel: { enabled: true, writesEnabled: false }, userDirectory: { enabled: false }, notifications: { enabled: false },
    adminAuth: { idleMinutes: 30, maxHours: 8 },
    auth: { signIn: true, registration: false, passwordReset: false, accessTokenMinutes: 10, refreshTokenDays: 7, rememberMeDays: 30 },
    publicSite: { mediaConfigured: true, detailsLoginGate: false, bankContactDetailsPublic: false }, database: { auctionReadsReadOnly: true },
  },
});

const authSessionData = () => ({ admin: auth.admin.admin, mustChangePassword: auth.admin.mustChangePassword, expiresAt: '2026-12-25T06:30:00.000Z', absoluteExpiresAt: '2026-12-25T14:00:00.000Z' });

/** Resets every mock and installs defaults: nobody signed in, admin sign-in available, API data present. */
export function resetAdminMocks() {
  vi.clearAllMocks();
  signedInAs(null);
  auth.admin = null;
  auth.permissions = ['admin:read', 'users:read'];
  auth.writes = false;
  auth.pricingWrites = false;
  auth.uploads = false;
  sessionEndedListeners.clear();
  const a = adminServiceModule.adminService;
  const aa = adminServiceModule.adminAuthService;
  adminServiceModule.probeDevPreview.mockResolvedValue(null);
  insightDefaults();

  authServiceModule.authService.status.mockResolvedValue({ data: { signIn: { available: true } } });
  authServiceModule.authService.logout.mockImplementation(async () => { auth.session = null; auth.onChange(null); });
  authServiceModule.refreshSession.mockImplementation(async () => { if (!auth.session) throw err(401, 'NO_SESSION'); auth.onChange(auth.session); return auth.session; });
  auctionServiceModule.auctionService.filters.mockResolvedValue({ data: { banks: [{ value: 'SBI', label: 'SBI', count: 4 }], cities: [{ value: 'Chennai', label: 'Chennai', count: 9 }], categories: [] } });

  // The admin sign-in API (/api/admin/auth/*), behaving like the server against an in-memory account.
  aa.status.mockResolvedValue({ data: { available: true } });
  aa.session.mockImplementation(async () => { if (!auth.admin) throw err(401, 'ADMIN_SESSION_REQUIRED'); return { data: authSessionData() }; });
  aa.login.mockImplementation(async ({ email, password }) => {
    if (email !== ADMIN.email || password !== PASSWORD) throw err(401, 'ADMIN_INVALID_CREDENTIALS', 'Incorrect email or password.');
    adminSignedIn(ADMIN);
    return { data: authSessionData() };
  });
  aa.logout.mockImplementation(async () => { auth.admin = null; return null; });
  aa.changePassword.mockImplementation(async () => { if (!auth.admin) throw err(401, 'ADMIN_SESSION_REQUIRED'); auth.admin.mustChangePassword = false; return { data: authSessionData() }; });

  // The panel API (/api/admin/*): the session check answers like requireAdminSession would.
  a.session.mockImplementation(async () => {
    if (!auth.admin) throw err(401, 'ADMIN_SESSION_REQUIRED', 'Please sign in to the admin panel.');
    if (auth.admin.mustChangePassword) throw err(403, 'ADMIN_PASSWORD_CHANGE_REQUIRED', 'Set a new password before using the admin panel.');
    const p = auth.permissions;
    const writeRole = ['ADMIN', 'SUPER_ADMIN'].includes(auth.admin.admin.role);
    const features = { userDirectory: p.includes('users:read'), notifications: false, writes: auth.writes && writeRole, writesApproved: auth.writes, writeRole, writerReady: auth.writes || auth.pricingWrites,
      pricingWrites: auth.pricingWrites && auth.admin.admin.role === 'SUPER_ADMIN', pricingWritesApproved: auth.pricingWrites, uploads: auth.uploads && auth.writes && writeRole, delete: false };
    return { data: { admin: auth.admin.admin, permissions: p, features } };
  });
  a.dashboard.mockResolvedValue(dashboardData());
  a.auctions.mockResolvedValue(page([auctionRow()], 60));
  a.auction.mockResolvedValue({ data: auctionDetail() });
  a.banks.mockResolvedValue(page([bankRow()], 1, { banks: 155, withoutBank: 5667 }));
  a.categories.mockResolvedValue({ data: [categoryRow()] });
  a.report.mockImplementation(async ({ groupBy }) => reportData(groupBy));
  a.userStats.mockResolvedValue({ data: userStats() });
  a.users.mockResolvedValue(page([]));
  a.user.mockResolvedValue({ data: null });
  a.notifications.mockRejectedValue(err(503, 'ADMIN_NOTIFICATIONS_UNAVAILABLE', "Admin notifications aren't available yet."));
  a.settings.mockResolvedValue(settingsData());
}

// ---- rendering ----------------------------------------------------------------------------------
export const where = { location: null };
function TrackLocation() { where.location = useLocation(); return null; }

/** Renders the real app routes (public + admin) at `path` with the given providers. */
export const makeRender = ({ AuthProvider, ToastProvider, AppRoutes }) => (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <AuthProvider><ToastProvider><AppRoutes /><TrackLocation /></ToastProvider></AuthProvider>
  </MemoryRouter>,
);

// ---- development preview and read-only insights ------------------------------------------------
/** What GET /api/admin/dev/session returns (backend/src/admin/devPreview.js). */
export const devPreviewSession = () => ({
  data: {
    admin: { id: null, email: null, fullName: 'Development preview', role: 'VIEWER' },
    permissions: ['admin:read'],
    features: { devPreview: true, userDirectory: false, notifications: false, writes: false },
  },
});

/** Shapes match GET /api/admin/payments/summary; figures are test values. */
export const paymentSummaryData = (over = {}) => ({
  unit: 'paise', total: 3, amount: 4497, withPaymentId: 0, linkedAccounts: 2, currencies: 1,
  first: '2026-02-27T10:00:00+05:30', last: '2026-04-02T10:00:00+05:30',
  byStatus: [{ status: 'created', count: 3, amount: 4497 }],
  byMonth: [{ month: '2026-02', count: 2, amount: 1998 }, { month: '2026-04', count: 1, amount: 2499 }],
  pricePoints: [{ amount: 999, currency: 'INR', count: 2 }, { amount: 2499, currency: 'INR', count: 1 }],
  ...over,
});
export const paymentRow = (over = {}) => ({
  id: 3, amount: 999, currency: 'INR', status: 'created', description: 'Premium Membership upgrade', createdAt: '2026-02-27T10:00:00+05:30',
  orderRef: '…Ab12', gatewayPaymentRecorded: false, linkedAccount: true, ...over,
});
export const subscriptionsData = (over = {}) => ({
  source: 'Auctions2.0 auctionhub_users + paid auctionhub_payment_orders', modes: ['live'], accounts: 5,
  premium: { accounts: 2, current: 1, expired: 1, expiringSoon: 0, noExpiry: 0 },
  byType: [{ type: 'PREMIUM', accounts: 1 }, { type: 'FREE', accounts: 4 }],
  expiryByMonth: [{ month: '2030-04', count: 1 }], byMode: [{ mode: 'live', orders: 2 }], planTablesExist: true,
  auctionBank: { available: true, source: 'AuctionBank users (separate system, read-only)', accounts: 16, premium: { accounts: 2 },
    byType: [{ type: 'PREMIUM', accounts: 2 }, { type: 'FREE', accounts: 13 }, { type: 'NOT_SET', accounts: 1 }] },
  asOf: '2026-12-25T12:00:00+05:30', ...over,
});
/** Fills every insight call with a harmless default so pages that load several of them render. */
export const insightDefaults = () => {
  const s = adminServiceModule.adminService;
  s.platform.mockResolvedValue({ data: { payments: { available: true, total: 3, withPaymentId: 0, amount: 4497 }, plans: { available: true, premium: { accounts: 1, expiringSoon: 0 } }, saved: { available: true, total: 2, accounts: 1, auctions: 2 }, media: { available: true, withNoticeFiles: 4, withoutPhoto: 5 }, blogs: { available: true, total: 0, featured: 0 } } });
  s.subscriptions.mockResolvedValue({ data: subscriptionsData() });
  s.paymentSummary.mockResolvedValue({ data: paymentSummaryData() });
  s.payments.mockResolvedValue(page([paymentRow()], 1));
  const totals = (over) => ({ orders: 0, paid: 0, failed: 0, refunded: 0, gross: 0, refunds: 0, net: 0, activePremium: 0, needsReview: 0, ...over });
  s.purchaseSummary.mockResolvedValue({ data: { currency: 'INR', live: totals({ paid: 2, gross: 4000, refunds: 1200, net: 2800, activePremium: 1 }), test: totals({ paid: 5, gross: 9999, needsReview: 1 }) } });
  s.purchases.mockResolvedValue(page([{ id: 1, mode: 'test', status: 'refunded', plan: '1 Month', months: 1, amount: 1200, refundedAmount: 1200, accountId: 77, razorpayOrderId: 'order_X1', razorpayPaymentId: 'pay_X1', createdAt: '2026-12-29T06:00:00Z' }], 1));
  s.purchaseEvents.mockResolvedValue(page([{ id: 1, mode: 'test', type: 'payment.captured', outcome: 'amount_mismatch', needsReview: true, razorpayOrderId: 'order_X2', razorpayPaymentId: 'pay_X2', receivedAt: '2026-12-29T06:00:00Z' }], 1));
  s.saved.mockResolvedValue({ data: { total: 2, accounts: 1, auctions: 2, top: [{ id: 101, saves: 2, exists: true, title: 'Flat in Tambaram', city: 'Chennai', bankName: 'SBI', listed: true }] } });
  s.mediaSummary.mockResolvedValue({ data: { auctions: 10, mainImage: 6, placeholderImage: 2, noticeColumn: 4, withGallery: 1, withNoticeFiles: 4, withoutPhoto: 5, withoutNotice: 3, imageFiles: 1, noticeFiles: 4, noticeTypes: [{ type: 'pdf', count: 4 }] } });
  s.media.mockResolvedValue(page([]));
  s.blogs.mockResolvedValue(page([], 0, { featured: 0 }));
  // Edit forms read the stored record; saves answer like the server with ADMIN_WRITES_APPROVED off.
  s.auctionRecord.mockResolvedValue({ data: auctionRecordData() });
  s.blog.mockResolvedValue({ data: blogRecordData() });
  const off = async () => { throw err(503, 'ADMIN_WRITES_DISABLED', 'Adding and editing are switched off.'); };
  for (const k of ['createAuction', 'updateAuction', 'addMedia', 'updateMedia', 'uploadMedia', 'createBlog', 'updateBlog']) s[k].mockImplementation(off);
};

/** GET /api/admin/auctions/:id/record: stored values exactly as they are, plus the edit version. */
export const auctionRecordData = (over = {}, values = {}) => ({
  id: 101, propertyId: 'PROP101', version: '2026-12-09 10:00:00.000000', createdAt: '2026-12-01 10:00:00', updatedAt: '2026-12-09 10:00:00',
  values: {
    title: 'Flat in Tambaram', bankName: 'SBI', city: 'Chennai', propertyType: 'Flat', reservePrice: '2500000.00', auctionDate: '2027-01-10T11:00', listed: true,
    auctionEndDate: null, emdLastDate: null, inspectionDate: null, emdAmount: '250000.00', bidIncrement: '10000.00', description: 'Two-bedroom flat.',
    locality: 'Tambaram', location: 'Plot 4, Main Road', area: '1200 Sqft', facing: null, ownership: null, possession: 'physical',
    bankContactDetails: 'Branch office', contactOfficer: null, contactNumber: null, borrowerName: null, imageUrl: '/uploads/a.jpg', noticeUrl: '/uploads/n.pdf',
    ...values,
  },
  images: ['/uploads/a.jpg'], notices: ['/uploads/n.pdf'], ...over,
});
/** GET /api/admin/blogs/:id */
export const blogRecordData = (over = {}) => ({
  id: 5, version: 'a'.repeat(64), createdAt: '2026-12-20 09:00:00', readTime: '1 min read',
  values: { title: 'How bank auctions work', content: 'Some words.', isFeatured: false, author: 'Team', category: 'Guides', excerpt: null, imageUrl: null }, ...over,
});
