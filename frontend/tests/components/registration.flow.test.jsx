// Registration → Login flow (email verification is optional) with mocked API responses. No network, no backend, no database.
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
      verifyEmail: vi.fn(),
      resendVerification: vi.fn(),
      captcha: vi.fn(),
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
const { default: VerifyEmail } = await import('@/pages/VerifyEmail');
const { RETURN_KEY } = await import('@/utils/authRedirect');

// Several tests type into a whole form with user-event; under a full parallel run that can pass 5 s.
vi.setConfig({ testTimeout: 20_000 });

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
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/login" element={<Login />} />
          <Route path="/properties/:id" element={<h1>Property page</h1>} />
          <Route path="/dashboard" element={<h1>Dashboard</h1>} />
          <Route path="/checkout/:planId" element={<h1>Checkout page</h1>} />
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
  await typeCaptcha(user);
}
/** The security picture (as in the other Madras Auction application); the mocked answer is accepted. */
async function typeCaptcha(user, answer = 'ab3Cd9') {
  await screen.findByTestId('captcha-image');
  await user.type(screen.getByLabelText(/characters in the picture/i), answer);
}
const CAPTCHA_BODY = { captchaId: 'cap-1', captchaAnswer: 'ab3Cd9' };
const apiError = (status, body = {}) => Object.assign(new Error(body.message ?? 'error'), { status, ...body });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  h.tokenStore.reset();
  Object.values(h.authService).forEach((fn) => fn.mockReset());
  h.authService.status.mockResolvedValue(AVAILABLE);
  h.authService.captcha.mockResolvedValue({ data: { id: 'cap-1', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresInSeconds: 300 } });
});

describe('Register page', () => {
  test('four fields plus the security picture (as in the other application); no mobile, no terms', () => {
    renderAt('/register');
    const form = document.querySelector('form');
    const inputs = [...form.querySelectorAll('input')].map((i) => i.name);
    expect(inputs).toEqual(['fullName', 'email', 'password', 'confirmPassword', 'captchaAnswer']);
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

  test('201 → Login with "Account created" and the email filled in; no code asked, no automatic sign-in', async () => {
    const user = userEvent.setup();
    h.authService.register.mockResolvedValue({ success: true, data: { message: 'Account created. You can now log in.', nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login'));
    expect(h.authService.register).toHaveBeenCalledTimes(1);
    const payload = h.authService.register.mock.calls[0][0];
    expect(Object.keys(payload)).toEqual(['fullName', 'email', 'password', 'confirmPassword', 'captchaId', 'captchaAnswer']);
    expect(payload).toMatchObject({ fullName: 'Meera Iyer', email: 'meera.iyer@example.com', ...CAPTCHA_BODY });
    expect(screen.getByText('Account created')).toBeTruthy();
    expect(screen.getByLabelText(/email address/i).value).toBe('meera.iyer@example.com');
    expect(screen.queryByText(/6-digit|verif/i)).toBeNull();
    expect(h.authService.verifyEmail).not.toHaveBeenCalled();
    expect(h.authService.login).not.toHaveBeenCalled();
    expect(h.tokenStore.get()).toBeNull();
  });

  test('optional code page: the right code opens Login with "Email verified"', async () => {
    const user = userEvent.setup();
    h.authService.verifyEmail.mockResolvedValue({ data: { message: 'Email verified.', nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
    renderAt('/verify-email?email=meera.iyer%40example.com');
    expect(screen.getByText(/This is optional: you can log in without it/)).toBeTruthy();
    await user.type(screen.getByLabelText(/verification code/i), '04 29 17');
    expect(screen.getByLabelText(/verification code/i).value).toBe('042917');
    await user.click(screen.getByRole('button', { name: /verify email/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login'));
    expect(h.authService.verifyEmail).toHaveBeenCalledWith({ email: 'meera.iyer@example.com', code: '042917' });
    expect(screen.getByText('Email verified')).toBeTruthy();
  });

  test('a wrong code is explained and nothing moves on; the email link fills the code in', async () => {
    const user = userEvent.setup();
    h.authService.verifyEmail.mockRejectedValue(apiError(400, { code: 'INVALID_CODE', message: 'This verification code is not valid.' }));
    renderAt('/verify-email?email=meera.iyer%40example.com&code=111111');
    expect(screen.getByLabelText(/verification code/i).value).toBe('111111');
    await user.click(screen.getByRole('button', { name: /verify email/i }));
    expect(await screen.findByText("That code didn't work")).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toMatch(/^\/verify-email/);
  });

  test('a rejected captcha shows a new picture and asks again; nothing is created', async () => {
    const user = userEvent.setup();
    h.authService.register.mockRejectedValue(apiError(400, { code: 'CAPTCHA_INVALID', message: "The characters didn't match the picture." }));
    renderAt('/register');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText("The security characters didn't match")).toBeTruthy();
    expect(h.authService.captcha).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(/characters in the picture/i).value).toBe('');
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

describe('sign-in errors and the optional code page', () => {
  test('wrong password is the ordinary error (no mention of verification)', async () => {
    const user = userEvent.setup();
    h.authService.login.mockRejectedValue(apiError(401, { code: 'INVALID_CREDENTIALS', message: 'Incorrect email or password. Attempt 1 of 5.' }));
    renderAt('/login');
    await user.type(screen.getByLabelText(/email address/i), 'meera.iyer@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Wrong-Pass-1');
    await typeCaptcha(user);
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(await screen.findByText('Incorrect email or password', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText(/verif/i)).toBeNull();
  });

  test('"Send a new code": own security picture, sends email + captcha, shows the server message, then waits 60 s', async () => {
    const user = userEvent.setup();
    h.authService.resendVerification.mockResolvedValue({ data: { message: 'If this email has an account waiting for verification, we have sent a new 6-digit code.', email: 'meera.iyer@example.com' } });
    renderAt('/verify-email?email=meera.iyer%40example.com');
    expect(h.authService.captcha).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await typeCaptcha(user);
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText('Check your email', undefined, { timeout: 5000 })).toBeTruthy();
    expect(h.authService.resendVerification).toHaveBeenCalledWith({ email: 'meera.iyer@example.com', ...CAPTCHA_BODY });
    expect(screen.getByText(/we have sent a new 6-digit code/)).toBeTruthy();
    const wait = screen.getByRole('button', { name: /You can ask again in \d+ s/ });
    expect(wait.disabled).toBe(true);
    expect(h.authService.captcha).toHaveBeenCalledTimes(2); // a fresh picture after each try
  });

  test('"Send a new code" with a rejected captcha explains it and sends nothing more', async () => {
    const user = userEvent.setup();
    h.authService.resendVerification.mockRejectedValue(apiError(400, { code: 'CAPTCHA_INVALID', message: "The characters didn't match the picture." }));
    renderAt('/verify-email?email=meera.iyer%40example.com');
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await typeCaptcha(user);
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText("The security characters didn't match", undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send a new code' }).disabled).toBe(false);
  });

});

describe('return destination', () => {
  test('subscription journey: plan → register → log in → back at that plan\'s checkout', async () => {
    const user = userEvent.setup();
    h.authService.register.mockResolvedValue({ data: { nextStep: 'LOGIN', email: 'meera.iyer@example.com' } });
    renderAt('/register?next=%2Fcheckout%2F6-months');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login?next=%2Fcheckout%2F6-months'));
    h.authService.login.mockImplementation(async () => {
      const session = { accessToken: 'a'.repeat(40), user: { id: 9, fullName: 'Meera Iyer', email: 'meera.iyer@example.com', accountType: 'FREE' } };
      h.tokenStore.set(session);
      return session;
    });
    await user.type(screen.getByLabelText(/^password/i), VALID.password);
    await typeCaptcha(user);
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/checkout/6-months'));
    expect(screen.getByText('Checkout page')).toBeTruthy();
  });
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
    await typeCaptcha(user);
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/properties/3202'));
    expect(h.authService.login).toHaveBeenCalledWith({ email: 'meera.iyer@example.com', password: VALID.password, rememberMe: false, ...CAPTCHA_BODY });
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
    await typeCaptcha(user);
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
