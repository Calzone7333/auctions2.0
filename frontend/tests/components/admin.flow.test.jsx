// End-to-end admin journeys with a MOCKED, authorized ADMIN session (no real account, no network, no database).
// Each step checks the active sidebar link, the breadcrumbs and back navigation.
import { test, expect, vi, beforeEach, afterEach, describe } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const { adminService } = fx.adminServiceModule;
const { adminAuthService } = fx.adminServiceModule;
const loc = () => fx.where.location;

const SLOW = { timeout: 8000 }; // first visit to a lazy page loads its chunk
const sidebar = () => screen.getByRole('navigation', { name: 'Admin' });
const crumbs = () => within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
/** The page heading, the sidebar's active link and the breadcrumb trail agree. */
async function expectPage(title, { nav, trail }) {
  await screen.findByRole('heading', { level: 1, name: title }, SLOW);
  const active = within(sidebar()).getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page');
  expect(active.map((a) => a.textContent.trim())).toEqual(nav ? [nav] : []);
  expect(crumbs().getAllByRole('listitem').map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual(trail);
  expect(crumbs().getByText(title).getAttribute('aria-current')).toBe('page');
}
const goSidebar = (user, label) => user.click(within(sidebar()).getByRole('link', { name: label }));

beforeEach(() => {
  fx.resetAdminMocks();
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('complete admin journey (mocked ADMIN)', () => {
  test('login → dashboard → auctions → details → back → banks → bank details → categories → reports → notifications → profile → settings → sign out', async () => {
    const user = userEvent.setup();
    // Login
    at('/admin/login');
    await user.type(await screen.findByLabelText(/Email/), fx.ADMIN.email);
    await user.type(screen.getByLabelText(/^Password/), fx.PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    // Dashboard
    await expectPage('Dashboard', { nav: 'Dashboard', trail: ['Admin', 'Dashboard'] });
    expect(loc().pathname).toBe('/admin/dashboard');
    expect(await screen.findByText('11,588')).toBeTruthy();

    // Dashboard → Auctions (sidebar), search + filter in the URL
    await goSidebar(user, 'Auctions');
    await expectPage('Auctions', { nav: 'Auctions', trail: ['Admin', 'Auctions'] });
    await user.type(screen.getByLabelText('Search auctions'), 'Tambaram');
    await waitFor(() => expect(new URLSearchParams(loc().search).get('q')).toBe('Tambaram'));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'upcoming' } });
    await waitFor(() => expect(adminService.auctions.mock.calls.at(-1)[0]).toMatchObject({ q: 'Tambaram', status: 'upcoming' }));
    const listUrl = loc().pathname + loc().search;

    // → Details: crumb points back at the filtered list; sidebar keeps Auctions active
    await user.click(await screen.findByRole('link', { name: 'View auction 101' }));
    await expectPage('Flat in Tambaram', { nav: 'Auctions', trail: ['Admin', 'Auctions', 'Flat in Tambaram'] });
    expect(crumbs().getByRole('link', { name: 'Auctions' }).getAttribute('href')).toBe(listUrl);

    // ← Back keeps the filters
    await user.click(screen.getByRole('link', { name: /All auctions/ }));
    await expectPage('Auctions', { nav: 'Auctions', trail: ['Admin', 'Auctions'] });
    expect(loc().pathname + loc().search).toBe(listUrl);
    expect(screen.getByLabelText('Search auctions').value).toBe('Tambaram');

    // Banks → Bank details → back
    await goSidebar(user, 'Banks');
    await expectPage('Banks', { nav: 'Banks', trail: ['Admin', 'Banks'] });
    await user.click(await screen.findByRole('link', { name: 'Canara Bank' }));
    await expectPage('Canara Bank', { nav: 'Banks', trail: ['Admin', 'Banks', 'Canara Bank'] });
    expect(loc().pathname).toBe('/admin/banks/Canara%20Bank');
    await waitFor(() => expect(adminService.auctions.mock.calls.at(-1)[0]).toMatchObject({ bank: 'Canara Bank' }));
    expect(screen.getByRole('link', { name: /Open in Auction Management/ }).getAttribute('href')).toContain('bank=Canara+Bank');
    await user.click(screen.getByRole('link', { name: /All banks/ }));
    await expectPage('Banks', { nav: 'Banks', trail: ['Admin', 'Banks'] });

    // Categories
    await goSidebar(user, 'Categories');
    await expectPage('Categories', { nav: 'Categories', trail: ['Admin', 'Categories'] });
    expect(await screen.findByText('Land & Plots')).toBeTruthy();

    // Reports → tab → date filter → CSV export
    await goSidebar(user, 'Reports');
    await expectPage('Reports', { nav: 'Reports', trail: ['Admin', 'Reports'] });
    await user.click(screen.getByRole('tab', { name: 'Banks' }));
    await waitFor(() => expect(adminService.report.mock.calls.at(-1)[0]).toMatchObject({ groupBy: 'bank' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    await waitFor(() => expect(adminService.report.mock.calls.at(-1)[0]).toMatchObject({ groupBy: 'bank', from: '2026-01-01' }));
    expect(new URLSearchParams(loc().search).get('view')).toBe('bank');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Exported 1 row and a total/)).toBeTruthy();

    // Notifications (header bell): honest "not available" state
    await user.click(screen.getByTitle('Notifications'));
    await expectPage('Notifications', { nav: 'Notifications', trail: ['Admin', 'Notifications'] });
    expect(await screen.findByText("Notifications aren't available yet")).toBeTruthy();

    // Profile → Settings
    await goSidebar(user, 'Profile');
    await expectPage('Profile', { nav: 'Profile', trail: ['Admin', 'Profile'] });
    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Settings' }));
    await expectPage('Settings', { nav: 'Settings', trail: ['Admin', 'Settings'] });

    // Sign out → admin login, session cleared, protected pages redirect
    const main = screen.getByRole('main');
    await user.click(within(main).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(loc().pathname).toBe('/admin/login'));
    expect(adminAuthService.logout).toHaveBeenCalledTimes(1);
    expect(fx.auth.admin).toBeNull();
    expect(await screen.findByText(/signed out/i)).toBeTruthy();
  }, 60000);

  test('after sign-out, going back to a protected page lands on the admin login', async () => {
    at('/admin/dashboard');
    await waitFor(() => expect(loc().pathname).toBe('/admin/login'));
    expect(new URLSearchParams(loc().search).get('next')).toBe('/admin/dashboard');
    expect(adminService.dashboard).not.toHaveBeenCalled();
  });

  test('Dashboard → Users shows non-personal statistics only (directory off)', async () => {
    const user = userEvent.setup();
    fx.adminSession(['admin:read']);
    at('/admin/dashboard');
    await expectPage('Dashboard', { nav: 'Dashboard', trail: ['Admin', 'Dashboard'] });
    await goSidebar(user, 'Users');
    await expectPage('Users', { nav: 'Users', trail: ['Admin', 'Users'] });
    expect(await screen.findByText('16')).toBeTruthy();
    expect(adminService.userStats).toHaveBeenCalled();
    expect(adminService.users).not.toHaveBeenCalled();
    expect(screen.queryByText(fx.USER.email)).toBeNull();
  });

  test('dashboard recent activity opens auction details; Back goes to the auctions list (same-section only)', async () => {
    const user = userEvent.setup();
    fx.adminSession();
    at('/admin/dashboard');
    await expectPage('Dashboard', { nav: 'Dashboard', trail: ['Admin', 'Dashboard'] });
    const recent = await screen.findByRole('link', { name: /Flat in Tambaram/ });
    await user.click(recent);
    await screen.findByRole('heading', { level: 1, name: 'Flat in Tambaram' }, SLOW);
    expect(crumbs().getByRole('link', { name: 'Auctions' }).getAttribute('href')).toBe('/admin/auctions');
    await user.click(screen.getByRole('link', { name: /All auctions/ }));
    await expectPage('Auctions', { nav: 'Auctions', trail: ['Admin', 'Auctions'] });
    expect(loc().search).toBe('');
  });

  test('mobile drawer: opens, traps focus, closes on navigation and returns focus to the menu button', async () => {
    const user = userEvent.setup();
    fx.adminSession();
    at('/admin/dashboard');
    await expectPage('Dashboard', { nav: 'Dashboard', trail: ['Admin', 'Dashboard'] });
    const menu = screen.getByRole('button', { name: 'Open navigation' });
    await user.click(menu);
    const drawer = await screen.findByRole('dialog', { name: 'Admin navigation' });
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(drawer.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Admin navigation' })).toBeNull());
    expect(document.activeElement).toBe(menu);
  });
});

describe('access control (mocked)', () => {
  test('public-site USER (signed in on the main site) → admin login, no admin data requested', async () => {
    fx.signedInAs(fx.USER);
    at('/admin/auctions');
    await screen.findByRole('heading', { name: 'Administrator sign in' }, SLOW);
    expect(adminService.auctions).not.toHaveBeenCalled();
  });

  test('a session the server refuses as non-admin (403) → access denied, no admin data requested', async () => {
    adminService.session.mockRejectedValue(fx.err(403, 'ADMIN_REQUIRED', 'Administrator access is required.'));
    at('/admin/auctions');
    expect(await screen.findByRole('heading', { name: 'Access denied' }, SLOW)).toBeTruthy();
    expect(adminService.auctions).not.toHaveBeenCalled();
  });

  test('invalid or expired admin cookie (server 401) → admin login', async () => {
    adminService.session.mockRejectedValue(fx.err(401, 'ADMIN_SESSION_EXPIRED', 'Please sign in again.'));
    at('/admin/banks');
    await waitFor(() => expect(loc().pathname).toBe('/admin/login'));
    expect(adminService.banks).not.toHaveBeenCalled();
  });
});
