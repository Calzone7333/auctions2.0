// Registration → Login flow with mocked API responses. No network, no backend, no database.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

// ---- Mock the service layer (the only place that talks to the API) ------------------------------
const h = vi.hoisted(() => {
  let listener = () => {};
  let token = null;
  return {
    tokenStore: {
      get: () => token,
      set(session) { token = session?.accessToken ?? null; listener(session ?? null); },
      hasHint: () => false,
      subscribe(fn) { listener = fn; },
      reset() { token = null; listener = () => {}; },
    },
    authService: {
      status: vi.fn(),
      register: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      forgotPassword: vi.fn(),
    },
  };
});
vi.mock('@/services/authService', () => ({
  authService: h.authService,
  tokenStore: h.tokenStore,
  refreshSession: vi.fn(() => Promise.reject(new Error('no session'))),
  csrfHeaders: vi.fn(async () => ({})),
  meService: { savedIds: vi.fn(async () => ({ data: [] })) },
  contactService: {},
}));

const { AuthProvider } = await import('@/context/AuthContext');
const { default: Register, describeRegisterError } = await import('@/pages/Register');
const { default: Login } = await import('@/pages/Login');
const { RETURN_KEY } = await import('@/utils/authRedirect');

const AVAILABLE = { data: { registration: { available: true }, signIn: { available: true }, passwordReset: { available: false } } };
const VALID = { fullName: 'Meera Iyer', email: 'Meera.Iyer@Example.com', password: 'Coastal-Wind-77' };

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}
function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="/login" element={<Login />} />
          <Route path="/properties/:id" element={<h1>Property page</h1>} />
          <Route path="/dashboard" element={<h1>Dashboard</h1>} />
        </Routes>
        <Where />
      </AuthProvider>
    </MemoryRouter>,
  );
}

async function fillForm(user, values = VALID) {
  // The form opens only after GET /auth/status says registration.available === true.
  await waitFor(() => expect(screen.getByLabelText(/full name/i).matches(':disabled')).toBe(false));
  await user.type(screen.getByLabelText(/full name/i), values.fullName);
  await user.type(screen.getByLabelText(/email address/i), values.email);
  await user.type(screen.getByLabelText(/^password/i), values.password);
  await user.type(screen.getByLabelText(/confirm password/i), values.confirmPassword ?? values.password);
}
const apiError = (status, body = {}) => Object.assign(new Error(body.message ?? 'error'), { status, ...body });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  h.tokenStore.reset();
  Object.values(h.authService).forEach((fn) => fn.mockReset());
  h.authService.status.mockResolvedValue(AVAILABLE);
});

describe('Register page', () => {
  test('has exactly four fields: full name, email, password, confirm password (no mobile, no terms)', () => {
    renderAt('/register');
    const form = document.querySelector('form');
    const inputs = [...form.querySelectorAll('input')].map((i) => i.name);
    expect(inputs).toEqual(['fullName', 'email', 'password', 'confirmPassword']);
    expect(within(form).queryByLabelText(/mobile/i)).toBeNull();
    expect(form.querySelector('input[type=checkbox]')).toBeNull();
    expect(screen.queryByText(/terms/i)).toBeNull();
  });

  test('submit stays disabled until every field is valid; mismatched passwords are reported', async () => {
    const user = userEvent.setup();
    renderAt('/register');
    const submit = screen.getByRole('button', { name: /create account/i });
    expect(submit.disabled).toBe(true);
    await fillForm(user, { ...VALID, confirmPassword: 'Different-Pass-1' });
    expect(submit.disabled).toBe(true);
    await user.tab();
    expect(await screen.findByText(/passwords don't match/i)).toBeTruthy();
    expect(h.authService.register).not.toHaveBeenCalled();
  });

  test('201 → opens Login with the email prefilled, shows "Account created", does not sign in', async () => {
    const user = userEvent.setup();
    h.authService.register.mockResolvedValue({ success: true, data: { message: 'Account created. You can now log in.', nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login'));
    expect(h.authService.register).toHaveBeenCalledTimes(1);
    const payload = h.authService.register.mock.calls[0][0];
    expect(Object.keys(payload)).toEqual(['fullName', 'email', 'password', 'confirmPassword']);
    expect(payload).toMatchObject({ fullName: 'Meera Iyer', email: 'meera.iyer@example.com' });

    expect(screen.getByText('Account created')).toBeTruthy();
    expect(screen.getByLabelText(/email address/i).value).toBe('meera.iyer@example.com');
    expect(screen.getByLabelText(/^password/i).value).toBe('');
    expect(h.authService.login).not.toHaveBeenCalled();
    expect(h.tokenStore.get()).toBeNull();
  });

  test('400 → server field errors appear next to the fields', async () => {
    const user = userEvent.setup();
    h.authService.register.mockRejectedValue(apiError(400, { code: 'VALIDATION_ERROR', message: 'Invalid request parameters', details: [{ field: 'email', issue: 'Enter a valid email address.' }] }));
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Please check the highlighted fields')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.getByLabelText(/email address/i).getAttribute('aria-invalid')).toBe('true');
  });

  test('409 → "may already exist" with a Log in link that carries the email', async () => {
    const user = userEvent.setup();
    h.authService.register.mockRejectedValue(apiError(409, { code: 'ACCOUNT_EXISTS', message: 'An account with this email may already exist. Try logging in instead.' }));
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('An account may already exist')).toBeTruthy();
    await user.click(within(alert).getByRole('link', { name: /log in to your account/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login'));
    expect(screen.getByLabelText(/email address/i).value).toBe('Meera.Iyer@Example.com'.trim());
    expect(screen.queryByText('Account created')).toBeNull();
  });

  test('503 REGISTRATION_UNAVAILABLE → lists what it is waiting for and says no account was created', async () => {
    const user = userEvent.setup();
    h.authService.register.mockRejectedValue(apiError(503, {
      code: 'REGISTRATION_UNAVAILABLE', message: "Registration isn't enabled yet.",
      details: [{ field: 'prerequisite', code: 'SHARED_ACCOUNTS_NOT_APPROVED', issue: 'shared-account approval from the owner' }],
    }));
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText("Registration isn't available yet")).toBeTruthy();
    expect(screen.getByText('shared-account approval from the owner')).toBeTruthy();
    expect(screen.getByText('No account was created.')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/register');
  });

  test('503 DATABASE_UNAVAILABLE and network errors are explained without claiming success', () => {
    expect(describeRegisterError(apiError(503, { code: 'DATABASE_UNAVAILABLE', message: 'Temporarily unavailable.' })).alert.body).toMatch(/No account was created/);
    expect(describeRegisterError({ network: true }).alert.title).toMatch(/Can't reach/);
    expect(describeRegisterError(apiError(429, { message: 'Too many sign-up attempts.' })).alert.title).toBe('Too many attempts');
  });
});

describe('return destination', () => {
  test('?next= survives register → login → sign-in and lands on the auction', async () => {
    const user = userEvent.setup();
    h.authService.register.mockResolvedValue({ data: { nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
    h.authService.login.mockImplementation(async () => {
      const session = { accessToken: 'a'.repeat(40), user: { id: 1, fullName: 'Meera Iyer', email: 'meera.iyer@example.com' } };
      h.tokenStore.set(session);
      return session;
    });
    renderAt('/register?next=%2Fproperties%2F3202');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login?next=%2Fproperties%2F3202'));

    await user.type(screen.getByLabelText(/^password/i), VALID.password);
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/properties/3202'));
    expect(h.authService.login).toHaveBeenCalledWith({ email: 'meera.iyer@example.com', password: VALID.password, rememberMe: false });
  });

  test('the auction remembered by the "Show more" dialog is used when there is no ?next=, then cleared', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(RETURN_KEY, '/properties/12579');
    h.authService.login.mockImplementation(async () => {
      const session = { accessToken: 'b'.repeat(40), user: { id: 2, email: 'x@example.com' } };
      h.tokenStore.set(session);
      return session;
    });
    renderAt('/login');
    await user.type(screen.getByLabelText(/email address/i), 'x@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Some-Pass-12');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/properties/12579'));
    expect(sessionStorage.getItem(RETURN_KEY)).toBeNull();
  });

  test('unsafe ?next= values fall back to the dashboard', async () => {
    const { safeNext } = await import('@/utils/authRedirect');
    expect(safeNext('//evil.example')).toBe('/dashboard');
    expect(safeNext('https://evil.example')).toBe('/dashboard');
    expect(safeNext('/\\evil')).toBe('/dashboard');
    expect(safeNext('/properties/3202')).toBe('/properties/3202');
  });
});
