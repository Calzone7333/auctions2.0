// The email-verification page is gone: /verify-email is an ordinary "Page not found".
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/services/authService', () => ({
  authService: { status: vi.fn(async () => ({ data: { registration: { available: false }, signIn: { available: false } } })), logout: vi.fn() },
  tokenStore: { get: () => null, set: () => {}, hasHint: () => false, subscribe: () => {} },
  refreshSession: vi.fn(() => Promise.reject(new Error('none'))),
  meService: {},
  contactService: {},
}));
vi.mock('@/services/auctionService', () => ({}));

const { AuthProvider } = await import('@/context/AuthContext');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const { PATHS } = await import('@/config/site');

let consoleError;
beforeEach(() => { consoleError = vi.spyOn(console, 'error'); });
afterEach(() => { expect(consoleError.mock.calls.map((c) => String(c[0]))).toEqual([]); });

const at = (path) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><AppRoutes /></AuthProvider></MemoryRouter>);

test('/verify-email renders Page not found', async () => {
  at('/verify-email?token=abc');
  expect(await screen.findByText('Page not found')).toBeTruthy();
});

test('/register still renders the four-field form', async () => {
  at('/register');
  expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeTruthy();
  expect([...document.querySelectorAll('main form input')].map((i) => i.name)).toEqual(['fullName', 'email', 'password', 'confirmPassword']);
});

test('PATHS no longer has verifyEmail', () => {
  expect(PATHS.verifyEmail).toBeUndefined();
});

test('/login renders without console errors and offers Create an account', async () => {
  at('/login');
  expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe('/register');
});
