// First Super Admin setup page (/admin/setup#key=…) with a mocked API. No network, no database.
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);
vi.setConfig({ testTimeout: 20_000 });

const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const { adminAuthService } = fx.adminServiceModule;
const loc = () => fx.where.location;
const SLOW = { timeout: 8000 };
const KEY = 'k'.repeat(43);
const LINK = `/admin/setup#key=${KEY}`;
const PW = 'Harbour-Lights-2027';

afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(() => { fx.resetAdminMocks(); adminAuthService.setupStatus.mockReset().mockResolvedValue({ data: { open: true } }); adminAuthService.setup.mockReset(); });
const heading = () => screen.findByRole('heading', { name: 'Create the Super Admin' }, SLOW);
async function fill(user, over = {}) {
  const v = { name: 'Asha Raman', email: 'Owner@Example.com', password: PW, confirm: PW, ...over };
  await user.type(screen.getByLabelText(/^Name/), v.name); await user.type(screen.getByLabelText(/^Email/), v.email);
  await user.type(screen.getByLabelText(/^Password/), v.password); await user.type(screen.getByLabelText(/^Confirm Password/), v.confirm);
}

test('private link: exactly four fields, and the key leaves the address bar', async () => {
  at(LINK); await heading();
  expect([...document.querySelectorAll('form input')].map((i) => i.name)).toEqual(['fullName', 'email', 'password', 'confirmPassword']);
  expect(adminAuthService.setupStatus).toHaveBeenCalledWith(KEY);
  await waitFor(() => expect(loc().pathname + loc().search + loc().hash).toBe('/admin/setup'));
});
test('created → normal sign-in page with a notice and the email; the role is never sent', async () => {
  const user = userEvent.setup(); adminAuthService.setup.mockResolvedValue({ data: { nextStep: 'LOGIN' } });
  at(LINK); await heading(); await fill(user); await user.click(screen.getByRole('button', { name: 'Create Super Admin' }));
  expect(await screen.findByText(/Super Admin account created/, undefined, SLOW)).toBeTruthy();
  expect(loc().pathname).toBe('/admin/login'); expect(screen.getByLabelText(/^Email/).value).toBe('owner@example.com');
  expect(adminAuthService.setup).toHaveBeenCalledWith(KEY, { fullName: 'Asha Raman', email: 'owner@example.com', password: PW, confirmPassword: PW });
});
test('mismatched or weak passwords are explained and nothing is sent', async () => {
  const user = userEvent.setup(); at(LINK); await heading(); await fill(user, { password: 'short1', confirm: 'other' });
  await user.click(screen.getByRole('button', { name: 'Create Super Admin' }));
  expect(await screen.findByText("Passwords don't match.")).toBeTruthy(); expect(screen.getByText(/must meet every requirement/)).toBeTruthy();
  expect(adminAuthService.setup).not.toHaveBeenCalled();
});
test('server field errors appear at the field', async () => {
  const user = userEvent.setup(); adminAuthService.setup.mockRejectedValue(Object.assign(new Error('x'), { status: 400, details: [{ field: 'password', issue: 'This password is too common. Choose a different one.' }] }));
  at(LINK); await heading(); await fill(user); await user.click(screen.getByRole('button', { name: 'Create Super Admin' }));
  expect(await screen.findByText(/too common/)).toBeTruthy();
});
test('production build: no key, a closed setup, or one closed meanwhile → only the normal sign-in page', async () => {
  vi.stubEnv('DEV', false);
  const signIn = () => screen.findByRole('heading', { name: 'Administrator sign in' }, SLOW);
  const a = at('/admin/setup'); await signIn(); expect(adminAuthService.setupStatus).not.toHaveBeenCalled(); a.unmount();
  adminAuthService.setupStatus.mockResolvedValueOnce({ data: { open: false } }); const b = at(LINK); await signIn(); expect(screen.queryByLabelText(/Confirm Password/)).toBeNull(); b.unmount();
  const user = userEvent.setup(); adminAuthService.setup.mockRejectedValue(fx.err(403, 'ADMIN_SETUP_CLOSED'));
  at(LINK); await heading(); await fill(user); await user.click(screen.getByRole('button', { name: 'Create Super Admin' })); await signIn();
  await waitFor(() => expect(loc().pathname).toBe('/admin/login'));
});
test('the sign-in page never links to setup', async () => {
  at('/admin/login'); await screen.findByRole('heading', { name: 'Administrator sign in' }, SLOW);
  expect([...document.querySelectorAll('a')].some((l) => /setup/.test(l.getAttribute('href') ?? ''))).toBe(false);
});

test('development build: a link without its key asks for the key; the server still decides', async () => {
  const user = userEvent.setup();
  at('/admin/setup');
  const field = await screen.findByLabelText(/^Setup key/, undefined, SLOW);
  expect(adminAuthService.setupStatus).not.toHaveBeenCalled();
  expect(screen.queryByLabelText(/Confirm Password/)).toBeNull();
  await user.type(field, KEY);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await heading();
  expect(adminAuthService.setupStatus).toHaveBeenCalledWith(KEY);
  expect(loc().hash).toBe('');
});
test('development build: a wrong key, or setup already done, shows "not open" and no form', async () => {
  const user = userEvent.setup();
  adminAuthService.setupStatus.mockResolvedValue({ data: { open: false } });
  at(`/admin/setup#key=${'w'.repeat(43)}`);
  expect(await screen.findByText('Setup is not open', undefined, SLOW)).toBeTruthy();
  expect(screen.queryByLabelText(/Confirm Password/)).toBeNull();
  await user.type(screen.getByLabelText(/^Setup key/), 'z'.repeat(43));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(adminAuthService.setupStatus).toHaveBeenLastCalledWith('z'.repeat(43)));
  expect(await screen.findByText('Setup is not open')).toBeTruthy();
  expect(screen.queryByLabelText(/Confirm Password/)).toBeNull();
});
