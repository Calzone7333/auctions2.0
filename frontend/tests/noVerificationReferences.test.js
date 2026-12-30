// Email verification is OPTIONAL (owner's decision 29 Dec 2026): registration goes straight to Login and sign-in never
// asks for it. Only the unlinked /verify-email page, its route and its two API calls may mention it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(jsx?|css|html)$/.test(n) ? [p] : [];
});
const rel = (f) => relative(SRC, f).split(sep).join('/');

const ALLOWED = [
  'config/site.js', // PATHS.verifyEmail
  'pages/VerifyEmail.jsx',
  'routes/AppRoutes.jsx',
  'services/authService.js', // verifyEmail, resendVerification
];

test('only the code page, its route and its API calls mention verification; registration and login never do', () => {
  const hits = files(SRC).filter((f) => /verify-email|verifyEmail|VERIFY_EMAIL|EMAIL_NOT_VERIFIED|resendVerification/.test(readFileSync(f, 'utf8'))).map(rel);
  assert.deepEqual(hits.filter((f) => !ALLOWED.includes(f)), []);
  for (const f of ['pages/VerifyEmail.jsx', 'services/authService.js', 'routes/AppRoutes.jsx']) assert.ok(hits.includes(f), f);
});

test('sign-in never asks for an emailed code (as in the other application)', () => {
  const login = readFileSync(join(SRC, 'components', 'auth', 'LoginForm.jsx'), 'utf8');
  assert.doesNotMatch(login, /name="code"|one-time-code|\botp\b/i);
});

test('the registration payload never includes phone or acceptTerms', async () => {
  const { toRegisterPayload } = await import('../src/utils/authValidation.js');
  const body = toRegisterPayload({ fullName: 'A B', email: 'a@b.co', password: 'x', confirmPassword: 'x', phone: '9876543210', acceptTerms: true });
  assert.ok(!('phone' in body) && !('acceptTerms' in body));
});
