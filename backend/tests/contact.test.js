// POST /api/contact: validation, spam protection and honest delivery status. No database is used.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createContactRouter } from '../src/contact/contact.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const NOW = 1_800_000_000_000;
const TOKEN = 'a'.repeat(43);
const VALID = Object.freeze({
  name: '  Asha   Raman ', email: ' Asha.R@Example.COM ', phone: '98765 43210', subject: 'listing',
  message: 'Is the reserve price for this flat in Anna Nagar inclusive of dues?', website: '', startedAt: NOW - 60_000,
});

function makeApp(opts = {}) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/contact', createContactRouter({ corsOrigins: [ORIGIN], now: () => NOW, rateLimitPerHour: 1000, ...opts }));
  app.use(errorHandler);
  return app;
}
const send = (app, body, { csrf = true, origin = ORIGIN } = {}) => {
  let r = request(app).post('/api/contact').set('Origin', origin);
  if (csrf) r = r.set('Cookie', `ah_csrf=${TOKEN}`).set('X-CSRF-Token', TOKEN);
  return r.send(body);
};

describe('POST /api/contact', () => {
  test('without a delivery channel: 503 CONTACT_UNAVAILABLE and nothing claims success', async () => {
    const res = await send(makeApp(), VALID);
    assert.equal(res.status, 503);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'CONTACT_UNAVAILABLE');
    assert.match(res.body.message, /not sent/);
  });

  test('status endpoint reports unavailable by default and available with a channel', async () => {
    assert.equal((await request(makeApp()).get('/api/contact/status')).body.data.available, false);
    assert.equal((await request(makeApp({ deliver: async () => {} })).get('/api/contact/status')).body.data.available, true);
  });

  test('with a channel: delivers the normalised enquiry and returns 200', async () => {
    const got = [];
    const res = await send(makeApp({ deliver: async (m) => got.push(m) }), VALID);
    assert.equal(res.status, 200);
    assert.equal(got.length, 1);
    assert.deepEqual({ ...got[0], receivedAt: undefined }, {
      name: 'Asha Raman', email: 'asha.r@example.com', phone: '+919876543210', subject: 'listing',
      message: VALID.message, receivedAt: undefined,
    });
  });

  test('delivery failure: 503 CONTACT_SEND_FAILED', async () => {
    const res = await send(makeApp({ deliver: async () => { throw new Error('SES down'); } }), VALID);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'CONTACT_SEND_FAILED');
  });

  test('CSRF is required, and other origins are refused', async () => {
    assert.equal((await send(makeApp(), VALID, { csrf: false })).body.code, 'CSRF_INVALID');
    assert.equal((await send(makeApp(), VALID, { origin: 'https://evil.example' })).body.code, 'ORIGIN_NOT_ALLOWED');
  });

  test('honeypot filled → rejected, never delivered', async () => {
    let delivered = 0;
    const res = await send(makeApp({ deliver: async () => { delivered++; } }), { ...VALID, website: 'http://spam.example' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'SUBMISSION_REJECTED');
    assert.equal(delivered, 0);
  });

  test('submitted too fast (< 3 s) or with a stale form → rejected', async () => {
    assert.equal((await send(makeApp(), { ...VALID, startedAt: NOW - 500 })).body.code, 'SUBMISSION_REJECTED');
    assert.equal((await send(makeApp(), { ...VALID, startedAt: NOW - 2 * 86_400_000 })).body.code, 'SUBMISSION_REJECTED');
  });

  test('field validation returns details per field', async () => {
    const res = await send(makeApp(), { ...VALID, name: 'A', email: 'nope', phone: '12345', subject: 'x', message: 'short' });
    assert.equal(res.status, 400);
    const fields = res.body.details.map((d) => d.field).sort();
    assert.deepEqual(fields, ['email', 'message', 'name', 'phone', 'subject']);
  });

  test('phone is optional; links are capped; unknown fields rejected', async () => {
    const got = [];
    const app = makeApp({ deliver: async (m) => got.push(m) });
    assert.equal((await send(app, { ...VALID, phone: '' })).status, 200);
    assert.equal(got[0].phone, null);
    const links = await send(app, { ...VALID, message: 'see http://a.example http://b.example http://c.example please' });
    assert.equal(links.status, 400);
    assert.equal((await send(app, { ...VALID, admin: true })).status, 400);
  });

  test('markup in the name is refused', async () => {
    const res = await send(makeApp(), { ...VALID, name: '<script>x</script>' });
    assert.equal(res.status, 400);
    assert.equal(res.body.details[0].field, 'name');
  });
});
