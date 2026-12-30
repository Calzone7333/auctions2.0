// Register page follows GET /api/auth/status: closed while registration is off, open once it's on.
import { test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ status: vi.fn(), register: vi.fn(), captcha: vi.fn() }));
vi.mock('@/services/authService', () => ({
  authService: { status: h.status, register: h.register, captcha: h.captcha, login: vi.fn(), logout: vi.fn() },
  tokenStore: { get: () => null, set: () => {}, hasHint: () => false, subscribe: () => {} },
  refreshSession: vi.fn(() => Promise.reject(new Error('none'))),
  meService: {}, contactService: {},
}));
const { default: Register, UNAVAILABLE_MESSAGE, STATUS_ERROR_MESSAGE, STATUS_RECHECK_MS, registrationAvailability } = await import('@/pages/Register');
const { resetAuthStatusCache } = await import('@/hooks/useAuthStatus');
// Typing a whole form with user-event can pass 5 s under a full parallel run.
vi.setConfig({ testTimeout: 20_000 });

const status = (available) => ({ data: { registration: { available }, signIn: { available }, passwordReset: { available: false } } });
const renderPage = () => render(<MemoryRouter><Register /></MemoryRouter>);
const fields = () => ['fullName', 'email', 'password', 'confirmPassword'].map((n) => document.querySelector(`input[name=${n}]`));
const submit = () => screen.getByRole('button', { name: /create account/i });

beforeEach(() => {
  h.status.mockReset(); h.register.mockReset(); resetAuthStatusCache();
  h.captcha.mockReset().mockResolvedValue({ data: { id: 'c-1', image: 'data:image/svg+xml;base64,', expiresInSeconds: 300 } });
});
/** The security picture's answer (checked by the server; mocked here). */
const typeCaptcha = async (user) => user.type(await screen.findByLabelText(/Characters in the picture/), 'Ab3dEf');
// Inside a disabled <fieldset> an input's own .disabled stays false; :disabled is what the browser applies.
const isDisabled = (el) => el.matches(':disabled');
const WAIT = { timeout: 4000 };

test('unavailable: message shown, every field and the button disabled, nothing can be submitted', async () => {
  h.status.mockResolvedValue(status(false));
  renderPage();
  expect(await screen.findByTestId('registration-unavailable')).toHaveProperty('textContent', UNAVAILABLE_MESSAGE);
  expect(UNAVAILABLE_MESSAGE).toBe('Registration is temporarily unavailable. Please try again later.');
  for (const f of fields()) expect(isDisabled(f)).toBe(true);
  expect(submit().disabled).toBe(true);
  document.querySelector('form').requestSubmit();
  await new Promise((r) => setTimeout(r, 20));
  expect(h.register).not.toHaveBeenCalled();
});

test('available: no message, fields enabled, submit works once valid', async () => {
  const user = userEvent.setup();
  h.status.mockResolvedValue(status(true));
  h.register.mockResolvedValue({ data: { nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
  renderPage();
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false), WAIT);
  expect(screen.queryByTestId('registration-unavailable')).toBeNull();
  expect(screen.queryByTestId('registration-status-error')).toBeNull();
  for (const f of fields()) expect(isDisabled(f)).toBe(false);
  const [name, email, pw, confirm] = fields();
  await user.type(name, 'Meera Iyer'); await user.type(email, 'meera.iyer@example.com');
  await user.type(pw, 'Coastal-Wind-77'); await user.type(confirm, 'Coastal-Wind-77');
  await typeCaptcha(user);
  expect(submit().disabled).toBe(false);
  await user.click(submit());
  await waitFor(() => expect(h.register).toHaveBeenCalledTimes(1));
  expect(h.register.mock.calls[0][0]).toMatchObject({ captchaId: 'c-1', captchaAnswer: 'Ab3dEf' });
});

test('while the status is loading the form is closed', async () => {
  let resolve;
  h.status.mockReturnValue(new Promise((r) => { resolve = r; }));
  renderPage();
  expect(screen.getByTestId('registration-checking')).toBeTruthy();
  for (const f of fields()) expect(isDisabled(f)).toBe(true);
  expect(submit().disabled).toBe(true);
  await act(async () => { resolve(status(true)); });
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false), WAIT);
});

test('status request fails → form closed with "Unable to check…"; nothing can be submitted', async () => {
  h.status.mockRejectedValue(Object.assign(new Error('down'), { network: true }));
  renderPage();
  expect((await screen.findByTestId('registration-status-error')).textContent).toBe(STATUS_ERROR_MESSAGE);
  expect(STATUS_ERROR_MESSAGE).toBe('Unable to check registration availability. Please try again.');
  for (const f of fields()) expect(isDisabled(f)).toBe(true);
  expect(submit().disabled).toBe(true);
  document.querySelector('form').requestSubmit();
  await new Promise((r) => setTimeout(r, 20));
  expect(h.register).not.toHaveBeenCalled();
});

test('invalid status responses keep the form closed', async () => {
  for (const bad of [{ data: {} }, { data: { registration: {} } }, { data: { registration: { available: 'true' } } }, { data: null }, '<html>']) {
    resetAuthStatusCache();
    h.status.mockReset().mockResolvedValue(bad);
    const { unmount } = renderPage();
    expect(await screen.findByTestId('registration-status-error')).toBeTruthy();
    for (const f of fields()) expect(isDisabled(f)).toBe(true);
    unmount();
  }
  expect(registrationAvailability({ status: { registration: { available: true } }, loading: false })).toBe('available');
  expect(registrationAvailability({ status: null, loading: true })).toBe('checking');
});

test('recovery after a failure: "Try again", the 60-second re-check and window focus all reopen the form', async () => {
  const user = userEvent.setup();
  // Try again
  h.status.mockRejectedValueOnce(new Error('down')).mockResolvedValue(status(true));
  let view = renderPage();
  await screen.findByTestId('registration-status-error');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false), WAIT);
  view.unmount();

  // Periodic re-check
  resetAuthStatusCache();
  const realSetInterval = window.setInterval;
  const timers = [];
  const spy = vi.spyOn(window, 'setInterval').mockImplementation((fn, ms, ...rest) => { timers.push({ fn, ms }); return realSetInterval(() => {}, 1e9, ...rest); });
  h.status.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue(status(true));
  view = renderPage();
  await screen.findByTestId('registration-status-error');
  await act(async () => { timers.find((t) => t.ms === STATUS_RECHECK_MS).fn(); });
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false), WAIT);
  spy.mockRestore();
  view.unmount();

  // Window focus
  resetAuthStatusCache();
  h.status.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue(status(true));
  renderPage();
  await screen.findByTestId('registration-status-error');
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false), WAIT);
});

test('a failed re-check never opens a closed form', async () => {
  h.status.mockResolvedValueOnce(status(false)).mockRejectedValue(new Error('down'));
  renderPage();
  await screen.findByTestId('registration-unavailable');
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(screen.queryByTestId('registration-status-error') ?? screen.queryByTestId('registration-unavailable')).toBeTruthy(), WAIT);
  await new Promise((r) => setTimeout(r, 30));
  for (const f of fields()) expect(isDisabled(f)).toBe(true);
});

test('becomes available later: the periodic re-check opens the form without a reload', async () => {
  const realSetInterval = window.setInterval;
  const timers = [];
  vi.spyOn(window, 'setInterval').mockImplementation((fn, ms, ...rest) => { timers.push({ fn, ms }); return realSetInterval(() => {}, 1e9, ...rest); });
  h.status.mockResolvedValueOnce(status(false)).mockResolvedValue(status(true));
  renderPage();
  expect(await screen.findByTestId('registration-unavailable')).toBeTruthy();
  const recheck = timers.find((t) => t.ms === STATUS_RECHECK_MS);
  expect(recheck).toBeTruthy();
  await act(async () => { recheck.fn(); });
  await waitFor(() => expect(screen.queryByTestId('registration-unavailable')).toBeNull(), WAIT);
  for (const f of fields()) expect(isDisabled(f)).toBe(false);
});

test('focusing the tab re-checks the status too', async () => {
  h.status.mockResolvedValueOnce(status(false)).mockResolvedValue(status(true));
  renderPage();
  expect(await screen.findByTestId('registration-unavailable')).toBeTruthy();
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(screen.queryByTestId('registration-unavailable')).toBeNull(), WAIT);
});

test('switched off after the page loaded: a 503 REGISTRATION_UNAVAILABLE closes the form', async () => {
  const user = userEvent.setup();
  h.status.mockResolvedValueOnce(status(true)).mockResolvedValue(status(false));
  h.register.mockRejectedValue(Object.assign(new Error("Registration isn't enabled yet."), { status: 503, code: 'REGISTRATION_UNAVAILABLE', details: [] }));
  renderPage();
  await waitFor(() => expect(isDisabled(fields()[0])).toBe(false));
  const [name, email, pw, confirm] = fields();
  await user.type(name, 'Meera Iyer'); await user.type(email, 'meera.iyer@example.com');
  await user.type(pw, 'Coastal-Wind-77'); await user.type(confirm, 'Coastal-Wind-77');
  await typeCaptcha(user);
  await user.click(submit());
  expect(await screen.findByTestId('registration-unavailable', undefined, WAIT)).toBeTruthy();
  for (const f of fields()) expect(isDisabled(f)).toBe(true);
});

test('visitors never see the technical setup list in a production build; developers do in a development build', async () => {
  const waitingFor = ['shared-account approval from the owner (AUTH_SHARED_ACCOUNTS_APPROVED)', 'a session signing secret (JWT_ACCESS_SECRET)'];
  const closed = { data: { registration: { available: false, waitingFor }, signIn: { available: false, waitingFor }, passwordReset: { available: false } } };
  try {
    vi.stubEnv('DEV', false);
    h.status.mockResolvedValue(closed);
    const { unmount } = renderPage();
    expect(await screen.findByTestId('registration-unavailable')).toHaveProperty('textContent', UNAVAILABLE_MESSAGE);
    expect(screen.queryByText(/development details/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/AUTH_SHARED_ACCOUNTS_APPROVED|JWT_ACCESS_SECRET/);
    unmount();
  } finally { vi.unstubAllEnvs(); }
  resetAuthStatusCache();
  h.status.mockResolvedValue(closed);
  renderPage();
  expect(await screen.findByText(/development details/)).toBeTruthy();
  expect(document.body.textContent).toMatch(/AUTH_SHARED_ACCOUNTS_APPROVED/);
});
