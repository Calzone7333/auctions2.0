// Admin → Pricing plans: who can change plans (SUPER_ADMIN with pricing:write), add/edit with validation and a
// confirmation, enable/disable and show/hide with confirmations, server errors, and that there is no delete.
// Every API is mocked; nothing reaches a database.
import { test, expect, beforeEach, describe } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { err, adminSession, adminSignedIn, allowWrites, allowPricingWrites, ADMIN } = fx;
const { adminService } = fx.adminServiceModule;
// Pricing methods (not in the shared fixture list): added here.
for (const k of ['pricingPlans', 'createPricingPlan', 'updatePricingPlan']) adminService[k] ??= vi.fn();
const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const { validatePlan } = await import('@/admin/pages/PricingPlans');
const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });

const plan = (over = {}) => ({
  id: 1, slug: 'monthly', name: 'Monthly', description: 'One month', priceInr: 499, originalPriceInr: null, durationMonths: 1, features: ['All auction details'],
  badge: null, sortOrder: 0, enabled: true, visible: true, version: 3, updatedAt: '2026-12-28 10:00:00', ...over,
});
const PLANS = () => [plan(), plan({ id: 2, slug: 'yearly', name: 'Yearly', priceInr: 3999, durationMonths: 12, enabled: false, visible: true, version: 1 })];
/** role + whether the server grants pricing:write (SUPER_ADMIN while ADMIN_PRICING_WRITES_APPROVED is on). */
const asAdmin = (role = 'SUPER_ADMIN', { writes = true, generalWrites = false } = {}) => {
  adminSignedIn({ ...ADMIN, role });
  adminSession(['admin:read', ...(writes && role === 'SUPER_ADMIN' ? ['pricing:write'] : [])]);
  allowPricingWrites(writes);
  allowWrites(generalWrites);
};

beforeEach(() => {
  fx.resetAdminMocks();
  adminService.pricingPlans.mockReset().mockResolvedValue({ data: { configured: true, checkoutApproved: true, plans: PLANS() } });
  adminService.createPricingPlan.mockReset();
  adminService.updatePricingPlan.mockReset();
});

const row = async (name) => (await screen.findByText(name, { selector: 'p' })).closest('tr');

describe('viewing', () => {
  test('lists every plan with amount, duration, status, and how many are public', async () => {
    asAdmin();
    at('/admin/pricing');
    const monthly = await row('Monthly');
    expect(within(monthly).getAllByText('₹499').length).toBe(2); // amount and per month
    expect(within(monthly).getByText('Public')).toBeTruthy();
    const yearly = await row('Yearly');
    expect(within(yearly).getByText('Disabled')).toBeTruthy();
    expect(within(yearly).getByText('1 year')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/shows 1 of 2 plans/);
    expect(screen.getByRole('link', { name: /Pricing plans/ })).toBeTruthy(); // sidebar item
  });

  test('table missing (migration 005 not applied) → explains, offers no New plan', async () => {
    asAdmin();
    adminService.pricingPlans.mockResolvedValue({ data: { configured: false, checkoutApproved: false, plans: [] } });
    at('/admin/pricing');
    expect(await screen.findByText('Pricing plans are not set up yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New plan' })).toBeNull();
  });

  test('sales not approved (PRICING_APPROVED) → a warning above the plans', async () => {
    asAdmin();
    adminService.pricingPlans.mockResolvedValue({ data: { configured: true, checkoutApproved: false, plans: PLANS() } });
    at('/admin/pricing');
    expect(await screen.findByText("Plans are shown but can't be bought yet")).toBeTruthy();
  });

  test('there is no delete anywhere on the page', async () => {
    asAdmin();
    at('/admin/pricing');
    await row('Monthly');
    expect(screen.queryByRole('button', { name: /delete|remove/i })).toBeNull();
  });
});

describe('who can change plans', () => {
  test('ADMIN (no pricing:write) sees why and every change button is disabled', async () => {
    asAdmin('ADMIN');
    at('/admin/pricing');
    await row('Monthly');
    expect(screen.getByText(/Only SUPER_ADMIN accounts can change pricing plans/)).toBeTruthy();
    for (const name of ['Disable Monthly', 'Hide Monthly', 'Enable Yearly']) expect(screen.getByRole('button', { name }).disabled).toBe(true);
  });

  test('SUPER_ADMIN with pricing writes switched off sees the pricing switch reason, even if auction/blog editing is on', async () => {
    asAdmin('SUPER_ADMIN', { writes: false, generalWrites: true });
    at('/admin/pricing');
    await row('Monthly');
    expect(screen.getByText(/ADMIN_PRICING_WRITES_APPROVED/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Disable Monthly' }).disabled).toBe(true);
  });

  test('SUPER_ADMIN can change plans with only the pricing switch on (auction/blog editing off)', async () => {
    asAdmin('SUPER_ADMIN', { writes: true, generalWrites: false });
    at('/admin/pricing');
    await row('Monthly');
    expect(screen.queryByText(/switched off/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Disable Monthly' }).disabled).toBe(false);
  });
});

describe('enable / disable and show / hide', () => {
  test('disable asks first, then sends only that field with the version, and refreshes', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.updatePricingPlan.mockResolvedValue({ data: { ...plan({ enabled: false, version: 4 }), changed: ['enabled'] } });
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'Disable Monthly' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/can no longer be bought\. Existing subscriptions and payments are not changed/);
    expect(adminService.updatePricingPlan).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Yes, change it' }));
    await waitFor(() => expect(adminService.updatePricingPlan).toHaveBeenCalledWith(1, 3, { enabled: false }));
    expect(await screen.findByText('“Monthly” disabled.')).toBeTruthy();
    await waitFor(() => expect(adminService.pricingPlans).toHaveBeenCalledTimes(2));
  });

  test('cancel changes nothing', async () => {
    const user = userEvent.setup();
    asAdmin();
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'Hide Monthly' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(adminService.updatePricingPlan).not.toHaveBeenCalled();
  });

  test('someone saved first → conflict message with reload', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.updatePricingPlan.mockRejectedValue(err(409, 'ADMIN_EDIT_CONFLICT', 'Someone else changed this plan after you opened it.'));
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'Enable Yearly' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, change it' }));
    expect(await screen.findByText('Someone else saved first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the latest version' })).toBeTruthy();
  });
});

describe('add and edit', () => {
  test('new plan: validates, confirms with the amount, then creates with typed values', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.createPricingPlan.mockResolvedValue({ data: plan({ id: 3, slug: 'quarterly', name: 'Quarterly' }) });
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'New plan' }));
    await user.click(screen.getByRole('button', { name: 'Add plan' }));
    expect(await screen.findByText('4 fields need attention.')).toBeTruthy();
    expect(adminService.createPricingPlan).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/^Plan code/), 'quarterly');
    await user.type(screen.getByLabelText(/^Plan name/), 'Quarterly');
    await user.type(screen.getByLabelText(/^Amount/), '1299');
    await user.type(screen.getByLabelText(/^Duration/), '3');
    await user.type(screen.getByLabelText(/^Features/), 'All auction details{enter}Email alerts');
    await user.click(screen.getByLabelText(/^Enabled/));
    await user.click(screen.getByLabelText(/^Shown on Pricing page/));
    await user.click(screen.getByRole('button', { name: 'Add plan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/on the public Pricing page as soon as it is saved/);
    expect(dialog.textContent).toMatch(/₹1,299/);
    await user.click(within(dialog).getByRole('button', { name: 'Add plan' }));
    await waitFor(() => expect(adminService.createPricingPlan).toHaveBeenCalledWith({
      slug: 'quarterly', name: 'Quarterly', priceInr: 1299, originalPriceInr: null, durationMonths: 3, description: null,
      features: ['All auction details', 'Email alerts'], badge: null, sortOrder: 0, enabled: true, visible: true,
    }));
    expect(await screen.findByText('Plan “Quarterly” added.')).toBeTruthy();
  });

  test('edit: the code is read-only; only changed fields are sent; the dialog says old payments are unchanged', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.updatePricingPlan.mockResolvedValue({ data: { ...plan({ priceInr: 599, version: 4 }), changed: ['priceInr'] } });
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'Edit Monthly' }));
    expect(screen.getByLabelText(/^Plan code/).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Save changes' }).disabled).toBe(true);
    const amount = screen.getByLabelText(/^Amount/);
    await user.clear(amount);
    await user.type(amount, '599');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/payments already made and active subscriptions are not changed/);
    expect(dialog.textContent).toMatch(/₹499/);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(adminService.updatePricingPlan).toHaveBeenCalledWith(1, 3, { priceInr: 599 }));
  });

  test('original price and discount: the discount follows the prices, and typing one sets the amount', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.updatePricingPlan.mockResolvedValue({ data: { ...plan({ version: 4 }), changed: ['priceInr', 'originalPriceInr'] } });
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'Edit Monthly' }));
    const discount = () => screen.getByLabelText(/^Discount/);
    expect(discount().disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Original price/), '1000');
    expect(discount().value).toBe('50');
    await user.clear(discount());
    await user.type(discount(), '40');
    expect(screen.getByLabelText(/^Amount/).value).toBe('600');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(adminService.updatePricingPlan).toHaveBeenCalledWith(1, 3, { priceInr: 600, originalPriceInr: 1000 }));
  });

  test('server field errors and a duplicate code are shown', async () => {
    const user = userEvent.setup();
    asAdmin();
    adminService.createPricingPlan.mockRejectedValueOnce(err(409, 'ADMIN_DUPLICATE_PLAN', 'A plan with this code already exists.'));
    at('/admin/pricing');
    await user.click(await screen.findByRole('button', { name: 'New plan' }));
    await user.type(screen.getByLabelText(/^Plan code/), 'monthly');
    await user.type(screen.getByLabelText(/^Plan name/), 'Monthly again');
    await user.type(screen.getByLabelText(/^Amount/), '10');
    await user.type(screen.getByLabelText(/^Duration/), '1');
    await user.click(screen.getByRole('button', { name: 'Add plan' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add plan' }));
    expect(await screen.findByText('Already exists')).toBeTruthy();
  });
});

describe('validatePlan (same rules as the server)', () => {
  const ok = { slug: 'monthly', name: 'Monthly', priceInr: '499', durationMonths: '1', description: '', features: '', badge: '', sortOrder: '0', enabled: false, visible: false };
  test('valid', () => expect(validatePlan(ok, { creating: true })).toEqual({}));
  test.each([
    [{ priceInr: '0' }, 'priceInr'], [{ priceInr: '99.5' }, 'priceInr'], [{ priceInr: '-1' }, 'priceInr'], [{ priceInr: '10000001' }, 'priceInr'], [{ originalPriceInr: '499' }, 'originalPriceInr'], [{ originalPriceInr: '5.5' }, 'originalPriceInr'],
    [{ durationMonths: '0' }, 'durationMonths'], [{ durationMonths: '61' }, 'durationMonths'], [{ slug: 'Bad Code' }, 'slug'], [{ slug: 'a' }, 'slug'],
    [{ name: '' }, 'name'], [{ name: 'x'.repeat(61) }, 'name'], [{ features: 'a\nA' }, 'features'], [{ badge: 'x'.repeat(31) }, 'badge'], [{ sortOrder: '1000' }, 'sortOrder'],
  ])('%o → %s', (over, field) => expect(Object.keys(validatePlan({ ...ok, ...over }, { creating: true }))).toContain(field));
  test('the code is not checked when editing', () => expect(validatePlan({ ...ok, slug: '' }, { creating: false })).toEqual({}));
});
