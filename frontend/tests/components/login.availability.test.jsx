// Login page and "Show more" dialog follow GET /api/auth/status and fail closed: the sign-in form is usable
// only when the server reports signIn.available === true (requirement 8, 25 Dec 2026).
import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ status: vi.fn(), login: vi.fn() }));
vi.mock('@/services/authService', () => ({
  authService: { status: h.status, register: vi.fn(), login: h.login, logout: vi.fn() },
  tokenStore: { get: () => null, set: () => {}, hasHint: () => false, subscribe: () => {} },
  refreshSession: vi.fn(() => Promise.reject(new Error('none'))),
  meService: {}, contactService: {},
}));
const { AuthProvider } = await import('@/context/AuthContext');
const { default: Login } = await import('@/pages/Login');
const { default: LoginDialog } = await import('@/components/auth/LoginDialog');
const { featureAvailability, resetAuthStatusCache, SIGN_IN_STATUS_ERROR_MESSAGE } = await import('@/hooks/useAuthStatus');

const status = (available) => ({ data: { registration: { available }, signIn: { available }, passwordReset: { available: false }, accountChanges: { available: false } } });
const renderLogin = () => render(<MemoryRouter><AuthProvider><Login /></AuthProvider></MemoryRouter>);
const email = () => document.querySelector('input[name=email]');
const submit = () => screen.getByRole('button', { name: /^log in$/i });
const isDisabled = (el) => el.matches(':disabled');
const WAIT = { timeout: 4000 };

beforeEach(() => { h.status.mockReset(); h.login.mockReset(); resetAuthStatusCache(); });

test('featureAvailability is fail-closed', () => {
  expect(featureAvailability(status(true).data, 'signIn', false)).toBe('available');
  expect(featureAvailability(status(false).data, 'signIn', false)).toBe('unavailable');
  expect(featureAvailability(null, 'signIn', true)).toBe('checking');
  for (const bad of [null, {}, { signIn: {} }, { signIn: { available: 'true' } }, { signIn: { available: 1 } }]) {
    expect(featureAvailability(bad, 'signIn', false)).toBe('error');
  }
});

test('sign-in unavailable: notice shown, form and button disabled, nothing submitted', async () => {
  h.status.mockResolvedValue(status(false));
  renderLogin();
  expect(await screen.findByText("Sign-in isn't available yet")).toBeTruthy();
  expect(isDisabled(email())).toBe(true);
  expect(submit().disabled).toBe(true);
  document.querySelector('form').requestSubmit();
  await new Promise((r) => setTimeout(r, 20));
  expect(h.login).not.toHaveBeenCalled();
});

test('status request fails: form disabled with a retry; recovers when the server answers', async () => {
  const user = userEvent.setup();
  h.status.mockRejectedValueOnce(Object.assign(new Error('down'), { network: true })).mockResolvedValue(status(true));
  renderLogin();
  expect(await screen.findByTestId('signin-status-error')).toHaveProperty('textContent', SIGN_IN_STATUS_ERROR_MESSAGE);
  expect(isDisabled(email())).toBe(true);
  await user.click(screen.getByRole('button', { name: /try again/i }));
  await waitFor(() => expect(isDisabled(email())).toBe(false), WAIT);
});

test('while the status is loading the form is closed', async () => {
  h.status.mockReturnValue(new Promise(() => {}));
  renderLogin();
  expect(screen.getByTestId('signin-checking')).toBeTruthy();
  expect(isDisabled(email())).toBe(true);
});

test('sign-in available: form enabled, no notices', async () => {
  h.status.mockResolvedValue(status(true));
  renderLogin();
  await waitFor(() => expect(isDisabled(email())).toBe(false), WAIT);
  expect(submit().disabled).toBe(false);
  expect(screen.queryByTestId('signin-status-error')).toBeNull();
  expect(screen.queryByText("Sign-in isn't available yet")).toBeNull();
});

test('dialog: a failed status check shows the retry message, never the form', async () => {
  h.status.mockRejectedValue(new Error('down'));
  render(<MemoryRouter><AuthProvider><LoginDialog open onClose={() => {}} /></AuthProvider></MemoryRouter>);
  expect(await screen.findByTestId('signin-status-error')).toBeTruthy();
  expect(document.querySelector('input[name=email]')).toBeNull();
});
