// Auth routes: /verify-email is the optional 6-digit code page (nothing links to it; login never requires it).
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/services/authService', () => ({
  authService: {
    status: vi.fn(async () => ({ data: { registration: { available: false }, signIn: { available: false } } })),
    captcha: vi.fn(async () => ({ data: { id: 'c-1', image: 'data:image/svg+xml;base64,', expiresInSeconds: 300 } })),
    logout: vi.fn(),
  },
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

test('/verify-email renders the code page with the email and code from the link', async () => {
  at('/verify-email?email=asha%40example.com&code=042917');
  expect(await screen.findByRole('heading', { name: 'Verify your email' })).toBeTruthy();
  expect(screen.getByLabelText(/Email address/).value).toBe('asha@example.com');
  expect(screen.getByLabelText(/Verification code/).value).toBe('042917');
  expect(screen.getByRole('button', { name: 'Send a new code' })).toBeTruthy();
});

test('/register renders the four fields plus the security check', async () => {
  at('/register');
  expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeTruthy();
  expect([...document.querySelectorAll('main form input')].map((i) => i.name)).toEqual(['fullName', 'email', 'password', 'confirmPassword', 'captchaAnswer']);
});

test('PATHS.verifyEmail is the code page', () => {
  expect(PATHS.verifyEmail).toBe('/verify-email');
});

test('/login renders without console errors and offers Create an account', async () => {
  at('/login');
  expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe('/register');
});
