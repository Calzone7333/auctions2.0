// Registration is email-free: nothing in the frontend may call or link to the removed verification endpoint/page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(jsx?|css|html)$/.test(n) ? [p] : [];
});

test('no source file references verify-email, verifyEmail or VERIFY_EMAIL', () => {
  const hits = files(new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
    .filter((f) => /verify-email|verifyEmail|VERIFY_EMAIL|verification link/i.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});

test('the registration payload never includes phone or acceptTerms', async () => {
  const { toRegisterPayload } = await import('../src/utils/authValidation.js');
  const body = toRegisterPayload({ fullName: 'A B', email: 'a@b.co', password: 'x', confirmPassword: 'x', phone: '9876543210', acceptTerms: true });
  assert.ok(!('phone' in body) && !('acceptTerms' in body));
});
