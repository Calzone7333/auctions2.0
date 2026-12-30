// Development preview mode and the read-only insight pages (payments, subscriptions, media, blogs, admin accounts,
// auction form preview). Every API is mocked; the figures are test values, not live data.
import { test, expect, beforeEach, describe } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { err, page, auctionRow, auctionDetail, dashboardData, adminSession, devPreviewSession, paymentSummaryData, paymentRow } = fx;
const { adminService, adminAuthService, probeDevPreview } = fx.adminServiceModule;
const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const { validateAuction } = await import('@/admin/pages/AuctionForm');

const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const loc = () => fx.where.location;
const preview = () => probeDevPreview.mockResolvedValue(devPreviewSession());

beforeEach(() => {
  fx.resetAdminMocks();
  adminService.dashboard.mockResolvedValue(dashboardData());
});

describe('development preview', () => {
  test('when the server runs the preview, the panel opens without sign-in, clearly labelled', async () => {
    preview();
    at('/admin/dashboard');
    // The top banner is currently commented out in AdminLayout; the sidebar keeps the mode labelled.
    expect((await screen.findAllByText(/Development preview: no sign-in/)).length).toBeGreaterThan(0);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(adminService.session).not.toHaveBeenCalled();
    expect(adminService.dashboard).toHaveBeenCalled();
    expect(loc().pathname).toBe('/admin/dashboard');
  });

  test('there is no sign-out (no session exists) and the profile says so', async () => {
    preview();
    at('/admin/profile');
    expect(await screen.findByText('Development preview: no account is signed in')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull();
    expect(adminAuthService.session).not.toHaveBeenCalled();
  });

  test('when the preview is off, the normal admin sign-in rules apply (no session → login)', async () => {
    probeDevPreview.mockResolvedValue(null);
    adminService.session.mockRejectedValue(err(401, 'ADMIN_SESSION_REQUIRED'));
    at('/admin/dashboard');
    await screen.findByRole('heading', { name: /admin sign in|sign in/i });
    expect(loc().pathname).toBe('/admin/login');
    expect(adminService.dashboard).not.toHaveBeenCalled();
    expect(screen.queryByText('Development preview', { selector: 'strong' })).toBeNull();
  });

  test('the dashboard shows customer, billing and content counts', async () => {
    preview();
    at('/admin/dashboard');
    const section = await screen.findByRole('region', { name: 'Customers, billing and content' });
    expect(await within(section).findByText('Checkouts started')).toBeTruthy();
    expect(within(section).getByText(/0 confirmed paid/)).toBeTruthy();
    expect(within(section).getByText('Premium accounts')).toBeTruthy();
  });
});

describe('payments (read-only)', () => {
  test('purchases on this site: live revenue after refunds, test payments apart and labelled, messages to review', async () => {
    adminSession();
    at('/admin/payments');
    expect(await screen.findByText('Live revenue after refunds')).toBeTruthy();
    expect(await screen.findByText('₹2,800')).toBeTruthy();
    expect(screen.getByText(/never counted as revenue/)).toBeTruthy();
    expect((await screen.findAllByText('TEST')).length).toBeGreaterThan(0);
    expect(screen.getByText('amount mismatch')).toBeTruthy();
    expect(screen.getByText('77')).toBeTruthy();
    expect(adminService.purchaseEvents).toHaveBeenCalledWith(expect.objectContaining({ review: 'true' }));
  });

  test('orders are not called revenue; rows carry no personal details', async () => {
    adminSession();
    adminService.paymentSummary.mockResolvedValue({ data: paymentSummaryData() });
    adminService.payments.mockResolvedValue(page([paymentRow()], 1));
    at('/admin/payments');
    expect(await screen.findByText('Checkouts started')).toBeTruthy();
    expect(screen.getByText('Confirmed paid')).toBeTruthy();
    expect(await screen.findByText(/so these figures show checkouts started, not money received/)).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Payments' });
    expect(within(table).getByText('…Ab12')).toBeTruthy();
    expect(within(table).getByText('Order created')).toBeTruthy();
    expect(within(table).getByText('Not recorded')).toBeTruthy();
    expect(table.textContent).not.toMatch(/@|customer/i);
    expect(screen.getByRole('button', { name: 'Refund' }).disabled).toBe(true);
  });

  test('filters go to the API', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/payments');
    await screen.findByRole('table', { name: 'Payments' });
    await screen.findByRole('option', { name: 'Order created' });
    await user.selectOptions(screen.getByLabelText('Status'), 'created');
    expect(adminService.payments).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'created' }));
  });
});

describe('subscriptions (derived from account columns)', () => {
  test('shows plan counts; an empty account type is "Not set", not Free', async () => {
    adminSession();
    at('/admin/subscriptions');
    expect(await screen.findByText('Account type not set')).toBeTruthy();
    expect(screen.getAllByText('Premium accounts').length).toBeGreaterThan(0);
    expect(await screen.findByText(/The other application keeps no plan history/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New plan' }).disabled).toBe(true);
  });
});

describe('forms in the preview and with saving off', () => {
  test('in the preview the edit form is filled from the stored record, lists changes, and cannot save', async () => {
    const user = userEvent.setup();
    preview();
    at('/admin/auctions/101/edit');
    const title = await screen.findByLabelText(/^Title/);
    expect(title.value).toBe('Flat in Tambaram');
    expect(adminService.auctionRecord).toHaveBeenCalledWith('101');
    expect(screen.getByText('No changes yet.')).toBeTruthy();
    expect(screen.getByText(/development preview has no signed-in administrator/)).toBeTruthy();
    await user.type(title, ' (updated)');
    expect(screen.getByText('changed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' }).disabled).toBe(true);
    expect(adminService.updateAuction).not.toHaveBeenCalled();
  });

  test('the auction form validates like the server', () => {
    const blank = { title: 'Flat', propertyType: '', area: '', facing: '', ownership: '', possession: '', description: '', city: '', locality: '', location: '',
      reservePrice: '', emdAmount: '5', bidIncrement: '', auctionDate: '2027-01-10T11:00', auctionEndDate: '2027-01-09T11:00', emdLastDate: '', inspectionDate: '',
      bankName: '', bankContactDetails: '', contactOfficer: '', contactNumber: '', borrowerName: '', imageUrl: '', noticeUrl: '', listed: false };
    const e = validateAuction(blank, { today: '2026-12-25' });
    expect(Object.keys(e).sort()).toEqual(['auctionEndDate', 'bankName', 'city', 'propertyType', 'reservePrice', 'title']);
    const ok = { ...blank, title: 'Flat in Chennai', bankName: 'SBI', city: 'Chennai', propertyType: 'Flat', reservePrice: '100', emdAmount: '500', auctionEndDate: '' };
    expect(validateAuction(ok, { today: '2026-12-25' })).toEqual({ emdAmount: 'EMD can’t be more than the reserve price.' });
    expect(validateAuction({ ...ok, emdAmount: '', auctionDate: '2026-12-01T10:00' }, { today: '2026-12-25' })).toEqual({ auctionDate: 'The auction date can’t be in the past.' });
    expect(validateAuction({ ...ok, emdAmount: '', imageUrl: 'javascript:alert(1)', noticeUrl: '/uploads/a.exe', contactNumber: 'call me' }, { today: '2026-12-25' }))
      .toEqual(expect.objectContaining({ imageUrl: expect.any(String), noticeUrl: expect.any(String), contactNumber: expect.any(String) }));
    // Editing: a rule is only checked when one of its fields changed (existing data may already break it).
    expect(validateAuction({ ...ok }, { creating: false, changed: ['title'] })).toEqual({});
  });

  test('the auction list links to the new-auction form', async () => {
    adminSession();
    adminService.auctions.mockResolvedValue(page([auctionRow()], 1));
    at('/admin/auctions');
    const link = await screen.findByRole('link', { name: 'New auction' });
    expect(link.getAttribute('href')).toBe('/admin/auctions/new');
  });

  test('admin accounts: no invented accounts; the create form is a disabled preview', async () => {
    const user = userEvent.setup();
    preview();
    adminService.settings.mockResolvedValue({ data: { adminAccounts: { tableExists: false } } });
    at('/admin/admins');
    expect(await screen.findByText('No administrator accounts yet')).toBeTruthy();
    expect(await screen.findByText(/migration 002 is waiting for approval/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add administrator' }).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: /Preview the "Add administrator" form/ }));
    expect(screen.getByRole('button', { name: /Create account \(coming after approval\)/ }).disabled).toBe(true);
  });
});

describe('media and blogs', () => {
  test('media page shows real-shaped counts and filters', async () => {
    const user = userEvent.setup();
    adminSession();
    at('/admin/media');
    // The media page is lazy-loaded: give the first render more than findBy's 1 s default (flaked once under memory pressure).
    expect(await screen.findByText('2 more use a generic placeholder', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getAllByText('With notice files').length).toBeGreaterThan(0);
    await user.selectOptions(await screen.findByLabelText('Media'), 'noPhoto');
    expect(adminService.media).toHaveBeenLastCalledWith(expect.objectContaining({ has: 'noPhoto' }));
  });

  test('an empty blogs table shows an empty state and links to the new-post form', async () => {
    adminSession();
    at('/admin/blogs');
    expect(await screen.findByText('No blog posts yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'New post' }).getAttribute('href')).toBe('/admin/blogs/new');
  });
});
