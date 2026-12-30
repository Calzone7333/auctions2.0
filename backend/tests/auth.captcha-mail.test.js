// Captcha (same rules as the other application's CaptchaService) and the SMTP verification email. No network, no DB.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createCaptchaService } from '../src/auth/captcha.service.js';
import { CAPTCHA, readAuthConfig } from '../src/auth/auth.config.js';
import { createSmtpMailer, smtpConfigured } from '../src/auth/smtp.mailer.js';
import { newVerificationCode } from '../src/auth/registration.service.js';

const decode = (image) => Buffer.from(image.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');

describe('captcha', () => {
  test('6 characters from the look-alike-free alphabet (no O, 0, 1, I, l), drawn as outlines', () => {
    const c = createCaptchaService();
    for (let i = 0; i < 20; i += 1) {
      const { id, image, expiresInSeconds } = c.create();
      assert.match(id, /^[0-9a-f-]{36}$/);
      assert.equal(expiresInSeconds, 300);
      const svg = decode(image);
      assert.match(svg, /^<svg[\s\S]*<path[\s\S]*<\/svg>$/);
      assert.doesNotMatch(svg, /<text|<script|href=/i, 'no readable text, no script, no external reference');
    }
    assert.doesNotMatch(CAPTCHA.charset, /[O0I1l]/);
    assert.equal(CAPTCHA.length, 6);
  });

  test('the picture does not contain the answer as text', () => {
    const c = createCaptchaService({ generate: () => 'Hk7Rw3' });
    assert.ok(!decode(c.create().image).includes('Hk7Rw3'));
  });

  test('right answer passes once, in any letter case; the same id never passes twice', () => {
    const c = createCaptchaService({ generate: () => 'Hk7Rw3' });
    const { id } = c.create();
    assert.equal(c.verify(id, ' hK7rW3 '), true);
    assert.equal(c.verify(id, 'Hk7Rw3'), false, 'one use');
  });

  test('a wrong answer uses the captcha up too (as in the other application)', () => {
    const c = createCaptchaService({ generate: () => 'Hk7Rw3' });
    const { id } = c.create();
    assert.equal(c.verify(id, 'xxxxxx'), false);
    assert.equal(c.verify(id, 'Hk7Rw3'), false);
  });

  test('expires after 5 minutes', () => {
    let t = 1_000_000;
    const c = createCaptchaService({ now: () => t, generate: () => 'Hk7Rw3' });
    const a = c.create(); const b = c.create();
    t += 5 * 60_000; assert.equal(c.verify(a.id, 'Hk7Rw3'), true, 'exactly 5 minutes is still valid');
    t += 1; assert.equal(c.verify(b.id, 'Hk7Rw3'), false);
  });

  test('missing or unknown id / empty answer → false; memory stays bounded under a flood', () => {
    const c = createCaptchaService({ maxEntries: 50 });
    for (const [id, a] of [[undefined, 'x'], ['', 'x'], ['nope', 'x'], [c.create().id, ''], [c.create().id, '   ']]) assert.equal(c.verify(id, a), false);
    for (let i = 0; i < 500; i += 1) c.create();
    assert.ok(c.size <= 50, `size ${c.size}`);
  });
});

describe('verification code and SMTP mailer', () => {
  test('codes are always 6 digits, leading zeros kept', () => {
    for (let i = 0; i < 2000; i += 1) assert.match(newVerificationCode(), /^\d{6}$/);
  });

  const cfg = readAuthConfig({
    APP_BASE_URL: 'https://madrasauction.example/', SMTP_HOST: 'smtp.example.invalid', SMTP_PORT: '587',
    SMTP_USER: 'mailer', SMTP_PASSWORD: 'app-password', SMTP_FROM: 'Madras Auction <no-reply@example.invalid>',
  });

  test('smtpConfigured needs host, user, password and sender', () => {
    assert.equal(smtpConfigured(cfg.smtp), true);
    for (const k of ['host', 'user', 'password', 'from']) assert.equal(smtpConfigured({ ...cfg.smtp, [k]: '' }), false, k);
  });

  test('transport: STARTTLS required on 587, no file or URL access, timeouts set; one plain-text email with the code', async () => {
    const sent = []; let options;
    const mailer = createSmtpMailer(cfg, { createTransport: (o) => { options = o; return { sendMail: async (m) => { sent.push(m); } }; } });
    await mailer.sendVerificationEmail({ to: 'asha.r@example.com', fullName: 'Asha Raman', code: '042917' });
    assert.deepEqual({ host: options.host, port: options.port, secure: options.secure, requireTLS: options.requireTLS, disableFileAccess: options.disableFileAccess, disableUrlAccess: options.disableUrlAccess },
      { host: 'smtp.example.invalid', port: 587, secure: false, requireTLS: true, disableFileAccess: true, disableUrlAccess: true });
    assert.ok(options.connectionTimeout && options.socketTimeout);
    assert.equal(sent.length, 1);
    const m = sent[0];
    assert.equal(m.to, 'asha.r@example.com'); assert.equal(m.from, cfg.smtp.from);
    assert.match(m.subject, /Verify your email/);
    assert.match(m.text, /\n {4}042917\n/);
    assert.match(m.text, /https:\/\/madrasauction\.example\/verify-email\?email=asha\.r%40example\.com&code=042917/);
    assert.equal(m.html, undefined, 'plain text only, like the other application');
  });

  test('port 465 → TLS from the start (SMTP_SECURE=true)', async () => {
    let options;
    const c465 = readAuthConfig({ SMTP_HOST: 'h', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'u', SMTP_PASSWORD: 'p', SMTP_FROM: 'f@x.invalid' });
    await createSmtpMailer(c465, { createTransport: (o) => { options = o; return { sendMail: async () => {} }; } }).sendVerificationEmail({ to: 'a@b.invalid', code: '123456' });
    assert.equal(options.secure, true); assert.equal(options.requireTLS, false); assert.equal(options.port, 465);
  });
});
