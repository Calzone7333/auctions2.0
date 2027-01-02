// Admin panel: route protection, admin login, layout, dashboard and management modules.
// Every API is mocked (shared fixtures in admin.fixtures.jsx). The admin session is the independent
// auctionhub_admins sign-in (HttpOnly cookie, seen only through the server's answers); the public site's
// sign-in never opens the panel. No real account exists anywhere.
import { test, expect, vi, beforeEach, describe } from 'vitest';
import { act, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { ADMIN, USER, err, page, auctionRow, dashboardData, signedInAs, adminSession, adminSignedIn } = fx;
const { adminService, adminAuthService } = fx.adminServiceModule;
const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const { safeAdminNext } = await import('@/admin/config');
const { toCsv, cell } = await import('@/admin/utils/csv');
const { filterCategories } = await import('@/admin/pages/Categories');

const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const loc = () => fx.where.location;

beforeEach(() => fx.resetAdminMocks());

describe('route protection', () => {
  test('no admin session → /admin/dashboard redirects to the admin login with ?next; no data requested', async () => {
    at('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'Administrator sign in' })).toBeTruthy();
    expect(loc().pathname).toBe('/admin/login');
    expect(new URLSearchParams(loc().search).get('next')).toBe('/admin/dashboard');
    expect(adminService.dashboard).not.toHaveBeenCalled();
  });

  test("signed in on the PUBLIC site (even a users-table ADMIN) → still the admin login: the public sign-in doesn't open the panel", async () => {
    signedInAs({ ...USER, role: 'ADMIN' });
    localStorage.setItem('role', 'ADMIN');
    at('/admin/auctions');
    expect(await screen.findByRole('heading', { name: 'Administrator sign in' })).toBeTruthy();
    expect(adminService.auctions).not.toHaveBeenCalled();
    localStorage.removeItem('role');
  });

  test('a session the server says is not an admin (403 ADMIN_REQUIRED) → Access denied, no data', async () => {
    adminService.session.mockRejectedValue(err(403, 'ADMIN_REQUIRED'));
    at('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(adminService.dashboard).not.toHaveBeenCalled();
  });

  test('admin session → dashboard with the API figures, inside the admin layout (not the public one)', async () => {
    adminSession();
    at('/admin/dashboard');
    expect(await screen.findByText('11,588')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Admin' })).toBeTruthy();
    expect(screen.getByText('5,667 auctions have no bank recorded')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'How it works' })).toBeNull();
    expect(screen.getByText('8 of 10')).toBeTruthy(); // categories in use of the server's total, not a fixed number
    const { SITE } = await import('@/config/site');
    expect(screen.getAllByText(SITE.name, { exact: false }).length).toBeGreaterThan(0); // brand from SITE.name
    expect(screen.queryByText(/AuctionHub/)).toBeNull();
  });

  test('admin panel not approved (503 ADMIN_UNAVAILABLE) → explains, shows no data', async () => {
    adminService.session.mockRejectedValue(err(503, 'ADMIN_UNAVAILABLE', "The admin panel isn't enabled yet."));
    at('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'Admin panel not enabled yet' })).toBeTruthy();
    expect(adminService.dashboard).not.toHaveBeenCalled();
  });

  test('admin sign-in not set up (503 ADMIN_AUTH_UNAVAILABLE) → the login explains it and disables the form', async () => {
    adminService.session.mockRejectedValue(err(503, 'ADMIN_AUTH_UNAVAILABLE'));
    adminAuthService.status.mockResolvedValue({ data: { available: false, waitingFor: ['migration 002 (auctionhub_admins)'] } });
    at('/admin/dashboard');
    expect(await screen.findByText("Admin sign-in isn't enabled yet")).toBeTruthy();
    expect(screen.getByText('migration 002 (auctionhub_admins)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' }).disabled).toBe(true);
  });

  test('session ends while on a page (any panel request reports it) → login with "session ended"', async () => {
    adminSession();
    at('/admin/dashboard');
    await screen.findByText('11,588');
    act(() => fx.endAdminSession(err(401, 'ADMIN_SESSION_EXPIRED')));
    expect(await screen.findByText('Your session ended. Please sign in again.')).toBeTruthy();
    expect(loc().pathname).toBe('/admin/login');
  });

  test('account disabled or locked mid-session → login says so', async () => {
    adminSession();
    at('/admin/banks');
    await screen.findByRole('heading', { name: 'Banks' }, { timeout: 8000 });
    act(() => fx.endAdminSession(err(403, 'ADMIN_DISABLED')));
    expect(await screen.findByText('This administrator account has been disabled.')).toBeTruthy();
  }, 15000);

  test('temporary password → every admin page goes to "Set a new password" first', async () => {
    adminSignedIn(ADMIN, { mustChangePassword: true });
    at('/admin/auctions');
    expect(await screen.findByRole('heading', { name: 'Set a new password' }, { timeout: 8000 })).toBeTruthy();
    expect(loc().pathname).toBe('/admin/change-password');
    expect(adminService.auctions).not.toHaveBeenCalled();
  }, 15000);

  test('/admin redirects to the dashboard', async () => {
    adminSession();
    at('/admin');
    await screen.findByText('11,588');
    expect(loc().pathname).toBe('/admin/dashboard');
  });

  test('public routes still use the public site', async () => {
    at('/login');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  });
});

describe('admin login (auctionhub_admins: email and password, no authenticator code)', () => {
  const fill = async (user, { email = ADMIN.email, password = fx.PASSWORD } = {}) => {
    await user.type(await screen.findByLabelText(/Email/), email);
    await user.type(screen.getByLabelText(/^Password/), password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  test('the form has only email and password; validates before calling the server', async () => {
    const user = userEvent.setup();
    at('/admin/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your password.')).toBeTruthy();
    expect(screen.queryByLabelText(/Authenticator|code/i)).toBeNull();
    expect(screen.queryByText(/authenticator|two-step/i)).toBeNull();
    expect(adminAuthService.login).not.toHaveBeenCalled();
  });

  test('wrong password → one generic error, nothing else revealed; password field cleared', async () => {
    const user = userEvent.setup();
    at('/admin/login');
    await fill(user, { password: 'Wrong-Password-99' });
    expect(await screen.findByText('Incorrect email or password.')).toBeTruthy();
    expect(screen.getByLabelText(/^Password/).value).toBe('');
    expect(adminService.session).not.toHaveBeenCalled();
  });

  test('public-site credentials are not admin credentials', async () => {
    const user = userEvent.setup();
    at('/admin/login');
    await fill(user, { email: USER.email });
    expect(await screen.findByText('Incorrect email or password.')).toBeTruthy();
    expect(fx.authServiceModule.authService.login).not.toHaveBeenCalled();
  });

  test('locked, disabled and rate-limited sign-ins get clear messages', async () => {
    const user = userEvent.setup();
    for (const [e, text] of [
      [err(423, 'ADMIN_LOCKED'), /temporarily locked/],
      [err(403, 'ADMIN_DISABLED'), /has been disabled/],
      [Object.assign(err(429, 'RATE_LIMITED', 'Too many sign-in attempts. Please wait a few minutes.')), /Too many sign-in attempts/],
    ]) {
      adminAuthService.login.mockRejectedValueOnce(e);
      const { unmount } = at('/admin/login');
      await fill(user);
      expect(await screen.findByText(text)).toBeTruthy();
      unmount();
    }
  });

  test('valid admin → sent to ?next; only email (normalised) and password are sent, never a role', async () => {
    const user = userEvent.setup();
    at('/admin/login?next=%2Fadmin%2Fauctions');
    await fill(user, { email: '  Admin@Example.TEST ' });
    expect(adminAuthService.login).toHaveBeenCalledWith({ email: ADMIN.email, password: fx.PASSWORD });
    await screen.findByRole('heading', { name: 'Auctions' }, { timeout: 8000 });
    expect(loc().pathname).toBe('/admin/auctions');
  }, 15000);

  test('already signed in to the admin panel → the login page moves straight on', async () => {
    adminSession();
    at('/admin/login?next=%2Fadmin%2Fdashboard');
    expect(await screen.findByText('11,588', {}, { timeout: 8000 })).toBeTruthy();
    expect(loc().pathname).toBe('/admin/dashboard');
  }, 15000);

  test('temporary password → sign-in leads to "Set a new password", then on to ?next', async () => {
    const user = userEvent.setup();
    adminAuthService.login.mockImplementationOnce(async () => { adminSignedIn(ADMIN, { mustChangePassword: true }); return { data: { admin: ADMIN, mustChangePassword: true } }; });
    at('/admin/login?next=%2Fadmin%2Fbanks');
    await fill(user);
    await screen.findByRole('heading', { name: 'Set a new password' }, { timeout: 8000 });
    await user.type(screen.getByLabelText(/^Current password/), fx.PASSWORD);
    await user.type(screen.getByLabelText(/^New password/), 'Brand-New-Pass-2028');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'Brand-New-Pass-2028');
    await user.click(screen.getByRole('button', { name: 'Set password and continue' }));
    expect(adminAuthService.changePassword).toHaveBeenCalledWith({ currentPassword: fx.PASSWORD, password: 'Brand-New-Pass-2028', confirmPassword: 'Brand-New-Pass-2028' });
    await screen.findByRole('heading', { name: 'Banks' }, { timeout: 8000 });
    expect(loc().pathname).toBe('/admin/banks');
  }, 20000);

  test('rejects open redirects in ?next', () => {
    expect(safeAdminNext('/admin/banks')).toBe('/admin/banks');
    for (const bad of ['https://evil.test', '//evil.test', '/\\evil', '/dashboard', '/admin/login', '/admin/change-password', null]) expect(safeAdminNext(bad)).toBe('/admin/dashboard');
  });

  test('logout from the profile menu ends the admin session and returns to the admin login', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/dashboard');
    await screen.findByText('11,588');
    await user.click(screen.getByRole('button', { name: /Test Admin/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(adminAuthService.logout).toHaveBeenCalled();
    expect(await screen.findByText("You've been signed out.")).toBeTruthy();
    expect(loc().pathname).toBe('/admin/login');
    expect(fx.auth.admin).toBeNull();
  });
});

describe('layout', () => {
  test('mobile drawer opens from the top bar and closes with Escape', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/dashboard');
    await screen.findByText('11,588');
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = screen.getByRole('dialog', { name: 'Admin navigation' });
    expect(within(drawer).getByRole('link', { name: 'Auctions' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Admin navigation' })).toBeNull();
  });

  test('breadcrumbs and tab title follow the page', async () => {
    adminSession();
    at('/admin/banks');
    adminService.banks.mockResolvedValue(page([]));
    await screen.findByRole('heading', { name: 'Banks' });
    expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Admin' })).toBeTruthy();
    expect(document.title).toMatch(/^Banks · Admin/);
  });
});

describe('dashboard', () => {
  beforeEach(() => { adminSession(); });

  test('shows loading skeletons, then the figures', async () => {
    let resolve;
    adminService.dashboard.mockReturnValue(new Promise((r) => { resolve = r; }));
    at('/admin/dashboard');
    await screen.findByRole('heading', { name: 'Dashboard' });
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    await act(async () => resolve(dashboardData()));
    expect(await screen.findByText('11,588')).toBeTruthy();
  });

  test('user counts unavailable → says so instead of inventing a number', async () => {
    adminService.dashboard.mockResolvedValue(dashboardData({ users: { available: false, reason: 'user counts could not be loaded' } }));
    at('/admin/dashboard');
    expect(await screen.findByText('Unavailable')).toBeTruthy();
  });

  test('non-personal user counts show without the user directory (no names or emails on the dashboard)', async () => {
    adminSession(['admin:read']);
    adminService.dashboard.mockResolvedValue(dashboardData({ users: { available: true, total: 16, admins: 7, premium: 2, blocked: 0, newLast30Days: 1, registrations: [{ month: '2026-12', count: 1 }] } }));
    at('/admin/dashboard');
    expect(await screen.findByText('16')).toBeTruthy();
    expect(screen.getByText('1 new in the last 30 days')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'New user registrations' })).toBeTruthy();
    expect(adminService.users).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/@example\.test/);
  });

  test('empty period → empty state, not a blank chart', async () => {
    adminService.dashboard.mockResolvedValue(dashboardData({ statusDistribution: [], topBanks: [], topCities: [], trend: { range: { from: '2030-01-01', to: '2030-01-31' }, months: [{ month: '2030-01', total: 0, upcoming: 0, completed: 0 }] } }));
    at('/admin/dashboard?from=2030-01-01&to=2030-01-31');
    expect((await screen.findAllByText('No data for this period')).length).toBe(4);
    expect(adminService.dashboard).toHaveBeenCalledWith({ from: '2030-01-01', to: '2030-01-31' });
  });

  test('API error → error state; Try again reloads', async () => {
    const user = userEvent.setup();
    adminService.dashboard.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503, code: 'DATABASE_UNAVAILABLE' }));
    at('/admin/dashboard');
    expect(await screen.findByText('Database unavailable')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('11,588')).toBeTruthy();
    expect(adminService.dashboard).toHaveBeenCalledTimes(2);
  });

  test('chart can be read as a table', async () => {
    const user = userEvent.setup();
    at('/admin/dashboard');
    await screen.findByText('11,588');
    const [tableButton] = screen.getAllByRole('button', { name: 'Table' });
    await user.click(tableButton);
    expect(screen.getByRole('columnheader', { name: 'Month' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '2026-12' })).toBeTruthy();
  });
});

describe('auction management', () => {
  beforeEach(() => { adminSession(); });
  const lastParams = () => adminService.auctions.mock.calls.at(-1)[0];

  test('lists rows with a details link', async () => {
    at('/admin/auctions');
    const link = await screen.findByRole('link', { name: 'Flat in Tambaram' });
    expect(link.getAttribute('href')).toBe('/admin/auctions/101');
    expect(screen.getByText(/Showing/)).toBeTruthy();
  });

  test('search is sent after typing pauses (min 2 characters)', async () => {
    const user = userEvent.setup();
    at('/admin/auctions');
    await screen.findByRole('link', { name: 'Flat in Tambaram' });
    await user.type(screen.getByLabelText('Search auctions'), 't');
    expect(await screen.findByText('Type at least 2 characters.')).toBeTruthy();
    await user.type(screen.getByLabelText('Search auctions'), 'ambaram');
    await waitFor(() => expect(lastParams().q).toBe('tambaram'));
    expect(loc().search).toContain('q=tambaram');
  });

  test('filters go to the API and reset the page', async () => {
    const user = userEvent.setup();
    at('/admin/auctions?page=3');
    await screen.findByRole('link', { name: 'Flat in Tambaram' });
    await user.selectOptions(screen.getByLabelText('Status'), 'upcoming');
    await waitFor(() => expect(lastParams()).toMatchObject({ status: 'upcoming', page: '1' }));
    await user.selectOptions(await screen.findByLabelText('Bank'), 'SBI');
    await waitFor(() => expect(lastParams()).toMatchObject({ status: 'upcoming', bank: 'SBI' }));
  });

  test('sortable column toggles order and exposes aria-sort', async () => {
    const user = userEvent.setup();
    at('/admin/auctions');
    await screen.findByRole('link', { name: 'Flat in Tambaram' });
    await user.click(screen.getByRole('button', { name: /Reserve price/ }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'reservePrice', order: 'desc' }));
    expect(screen.getByRole('columnheader', { name: /Reserve price/ }).getAttribute('aria-sort')).toBe('descending');
    await user.click(screen.getByRole('button', { name: /Reserve price/ }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'reservePrice', order: 'asc' }));
  });

  test('pagination requests the next page', async () => {
    const user = userEvent.setup();
    at('/admin/auctions');
    await screen.findByRole('link', { name: 'Flat in Tambaram' });
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastParams().page).toBe('2'));
  });

  test('no results → empty state', async () => {
    adminService.auctions.mockResolvedValue(page([], 0));
    at('/admin/auctions?q=zzzz');
    expect(await screen.findByText('Nothing matches these filters')).toBeTruthy();
  });

  test('details page shows the record; with saving off, Publish is disabled and Delete never exists', async () => {
    adminService.auction.mockResolvedValue({ data: { ...auctionRow(), listed: false, propertyType: 'Flat', gallery: [], documents: [{ url: 'https://media.test/n.pdf', type: 'pdf' }], bankContactDetails: 'Branch office' } });
    at('/admin/auctions/101');
    expect(await screen.findByRole('heading', { name: 'Flat in Tambaram' })).toBeTruthy();
    expect(screen.getByText('Unlisted')).toBeTruthy();
    expect(screen.getByText('Apartments & Flats')).toBeTruthy(); // category arrives as { slug, name }, like the real API
    expect(screen.getByRole('link', { name: /Notice PDF 1/ }).getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/admin/auctions/101/edit');
    expect(screen.getByRole('button', { name: 'Publish' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Delete' }).disabled).toBe(true);
    expect(screen.getByText(/Deleting is permanently off/)).toBeTruthy();
    // The stored image/notice rows are listed; adding is off with the switch off.
    expect(await screen.findByText('/uploads/a.jpg')).toBeTruthy();
    for (const b of screen.getAllByRole('button', { name: 'Add link' })) expect(b.disabled).toBe(true);
  });

  test('CSV category column is the category name, never an object', async () => {
    const { AUCTION_CSV } = await import('@/admin/pages/Auctions');
    const col = AUCTION_CSV.find((c) => c.header === 'Category');
    expect(col.value(auctionRow())).toBe('Apartments & Flats');
    expect(toCsv(AUCTION_CSV, [auctionRow()])).not.toContain('[object Object]');
  });

  test('CSV export uses the API rows and confirms with a toast', async () => {
    const user = userEvent.setup();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    adminService.auctions.mockResolvedValue(page([auctionRow()], 1));
    at('/admin/auctions');
    await screen.findByRole('link', { name: 'Flat in Tambaram' });
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Exported 1 auction.')).toBeTruthy();
    expect(URL.createObjectURL).toHaveBeenCalled();
  });
});

describe('other modules', () => {

  test('images & notices: View Details opens a popup listing every notice file type with its count; it closes', async () => {
    const user = userEvent.setup();
    adminSession();
    const noticeTypes = [{ type: 'pdf', count: 2100 }, { type: 'png', count: 60 }, { type: 'jpg', count: 40 }, { type: 'webp', count: 7 }, { type: 'crdownload', count: 3 }, { type: 'unknown', count: 2 }];
    adminService.mediaSummary.mockResolvedValue({ data: { auctions: 10, mainImage: 6, placeholderImage: 2, noticeColumn: 4, withGallery: 1, withNoticeFiles: 4, withoutPhoto: 5, withoutNotice: 3, imageFiles: 1, noticeFiles: 2212, noticeTypes } });
    at('/admin/media');
    const open = await screen.findByRole('button', { name: 'View Details' });
    expect(screen.queryByRole('group', { name: /Notice file types view/ })).toBeNull(); // the Chart / Table toggle is gone
    await waitFor(() => expect(open.disabled).toBe(false));
    expect(screen.queryByText(/most common/)).toBeNull(); // no summary line in the card
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    expect(refresh.getAttribute('title')).toBe('Refresh');
    expect(refresh.textContent).toBe(''); // icon only
    const header = ['Refresh', 'Upload files', 'Remove'].map((name) => screen.getByRole('button', { name }));
    expect(header[0].compareDocumentPosition(header[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header[1].compareDocumentPosition(header[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const calls = adminService.mediaSummary.mock.calls.length;
    await user.click(refresh);
    await waitFor(() => expect(adminService.mediaSummary.mock.calls.length).toBe(calls + 1));
    await waitFor(() => expect(open.disabled).toBe(false));
    await user.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'Notice File Types' });
    const cells = within(dialog).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(cells).toEqual([['PDF', '2,100', '94.9%'], ['PNG', '60', '2.7%'], ['JPG', '40', '1.8%'], ['WEBP', '7', '0.3%'], ['CRDOWNLOAD', '3', '0.1%'], ['UNKNOWN', '2', '<0.1%']]);
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(open);
    await screen.findByRole('dialog', { name: 'Notice File Types' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('users: without users:read nothing is requested and the page explains why', async () => {
    adminSession(['admin:read']);
    at('/admin/users');
    expect(await screen.findByText('User directory not enabled')).toBeTruthy();
    expect(adminService.users).not.toHaveBeenCalled();
  });

  test('users: with users:read, rows load and filters reach the API', async () => {
    const user = userEvent.setup();
    adminSession();
    adminService.users.mockResolvedValue(page([{ id: 2, fullName: 'Test User', email: 'user@example.test', role: 'USER', accountType: 'FREE', status: 'active', emailVerified: true, createdAt: '2026-02-01' }]));
    at('/admin/users');
    expect(await screen.findByRole('link', { name: 'Test User' })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Role'), 'ADMIN');
    await waitFor(() => expect(adminService.users.mock.calls.at(-1)[0]).toMatchObject({ role: 'ADMIN' }));
  });

  test('banks: search reaches the API; names open bank details, counts open filtered auctions', async () => {
    const user = userEvent.setup();
    adminSession();
    adminService.banks.mockResolvedValue(page([{ key: 'Canara Bank', label: 'Canara Bank', total: 1087, upcoming: 12, live: 0, completed: 1000, tbc: 75, reserveTotal: 1e9, nextAuction: null }], 1, { withoutBank: 5667 }));
    at('/admin/banks');
    const link = await screen.findByRole('link', { name: 'Canara Bank' });
    expect(link.getAttribute('href')).toBe('/admin/banks/Canara%20Bank');
    expect(screen.getByRole('link', { name: '12' }).getAttribute('href')).toBe('/admin/auctions?bank=Canara+Bank&status=upcoming');
    expect(screen.getByText(/5,667 auctions have no bank recorded/)).toBeTruthy();
    await user.type(screen.getByLabelText('Search banks'), 'canara');
    await waitFor(() => expect(adminService.banks.mock.calls.at(-1)[0]).toMatchObject({ q: 'canara' }));
  });

  test('categories: client-side search and filter', () => {
    const cats = [
      { slug: 'land', name: 'Land & Plots', total: 5, upcoming: 1, topPropertyTypes: [{ type: 'Vacant site', count: 3 }] },
      { slug: 'vehicles', name: 'Vehicles & Machinery', total: 0, upcoming: 0, topPropertyTypes: [] },
    ];
    expect(filterCategories(cats, { q: 'vacant', show: 'all' }).map((c) => c.slug)).toEqual(['land']);
    expect(filterCategories(cats, { q: '', show: 'used' }).map((c) => c.slug)).toEqual(['land']);
    expect(filterCategories(cats, { q: 'veh', show: 'upcoming' })).toEqual([]);
  });

  test('notifications: 503 → "not available yet", no invented items', async () => {
    adminSession();
    adminService.notifications.mockRejectedValue(err(503, 'ADMIN_NOTIFICATIONS_UNAVAILABLE', "Admin notifications aren't available yet."));
    at('/admin/notifications');
    expect(await screen.findByText("Notifications aren't available yet")).toBeTruthy();
    expect(screen.queryByText(/^(Read|Unread)$/)).toBeNull(); // no notification entries rendered
    expect(screen.queryByText("You're all caught up")).toBeNull();
  });

  test('profile: "Sign out everywhere" asks first; Cancel closes the dialog without calling the API', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/profile');
    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out everywhere?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(adminAuthService.logout).not.toHaveBeenCalled();
  });

  test('profile: password form validates before sending', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/profile');
    await user.click(await screen.findByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Enter your current password.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'short1' } });
    expect(await screen.findByText('Admin passwords must be at least 12 characters.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'Harbour-Lights-2030' } });
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), { target: { value: 'Different!1' } });
    expect(await screen.findByText("Passwords don't match.")).toBeTruthy();
    expect(adminAuthService.changePassword).not.toHaveBeenCalled();
  });

  test('settings: shows switches as read-only labels', async () => {
    adminSession();
    adminService.settings.mockResolvedValue({ data: {
      adminPanel: { enabled: true, writesEnabled: false }, userDirectory: { enabled: false }, notifications: { enabled: false },
      auth: { signIn: true, registration: true, passwordReset: false, accessTokenMinutes: 10, refreshTokenDays: 7, rememberMeDays: 30 },
      publicSite: { mediaConfigured: true, detailsLoginGate: false, bankContactDetailsPublic: false }, database: { auctionReadsReadOnly: true },
    } });
    at('/admin/settings');
    expect(await screen.findByText('10 minutes')).toBeTruthy();
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('CSV', () => {
  test('quotes, escapes and neutralises spreadsheet formulas', () => {
    expect(cell('a,b')).toBe('"a,b"');
    expect(cell('say "hi"')).toBe('"say ""hi"""');
    expect(cell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(cell('-5')).toBe("'-5");
    expect(cell(null)).toBe('');
    expect(toCsv([{ header: 'A', value: (r) => r.a }], [{ a: 1 }, { a: '@x' }])).toBe("A\r\n1\r\n'@x");
  });
});
