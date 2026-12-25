// Shared building blocks: rate limiter, cache-control middleware, response helpers, memoizeTtl.
// No database connection is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { noStore, privateNoStore } from '../src/middleware/cacheControl.js';
import { requireAuth } from '../src/middleware/requireAuth.js';
import { requireAuth as legacyRequireAuth } from '../src/auth/me.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { ok, created, noContent } from '../src/utils/response.js';
import { memoizeTtl } from '../src/utils/cache.js';

const appWith = (...mw) => {
  const app = express();
  app.get('/x', ...mw, (_req, res) => ok(res, { hi: 1 }));
  app.post('/c', (_req, res) => created(res, { id: 1 }));
  app.delete('/d', (_req, res) => noContent(res));
  app.use(errorHandler);
  return app;
};

test('rate limiter: 429 with code RATE_LIMITED, the given message and standard headers', async () => {
  const app = appWith(createRateLimiter({ windowMs: 60_000, limit: 2, message: 'Slow down please.' }));
  await request(app).get('/x').expect(200);
  await request(app).get('/x').expect(200);
  const res = await request(app).get('/x').expect(429);
  assert.deepEqual(res.body, { success: false, code: 'RATE_LIMITED', message: 'Slow down please.' });
  assert.ok(res.headers.ratelimit || res.headers['ratelimit-policy']);
});

test('public auction limiter answers 429 with the same shape (code added)', async () => {
  const { createAuctionRouter } = await import('../src/routes/auction.routes.js');
  const app = express();
  // fullLimit irrelevant; the public limit is 600 / 15 min, so drive it with a stub loader.
  app.use('/api/auctions', createAuctionRouter({ getAuction: async () => null, isGateActive: async () => false, sessionService: {} }));
  app.use(errorHandler);
  let last;
  for (let i = 0; i < 601; i += 1) last = await request(app).get('/api/auctions/1');
  assert.equal(last.status, 429);
  assert.equal(last.body.code, 'RATE_LIMITED');
  assert.equal(last.body.message, 'Too many requests, please slow down.');
});

test('noStore and privateNoStore set the expected headers', async () => {
  const a = await request(appWith(noStore)).get('/x').expect(200);
  assert.equal(a.headers['cache-control'], 'no-store');
  const b = await request(appWith(privateNoStore)).get('/x').expect(200);
  assert.equal(b.headers['cache-control'], 'private, no-store');
  assert.match(b.headers.vary, /Authorization/);
});

test('response helpers: ok / created / noContent', async () => {
  const app = appWith();
  assert.deepEqual((await request(app).get('/x').expect(200)).body, { success: true, data: { hi: 1 } });
  assert.deepEqual((await request(app).post('/c').expect(201)).body, { success: true, data: { id: 1 } });
  const d = await request(app).delete('/d').expect(204);
  assert.equal(d.text, '');
});

test('requireAuth: moved to middleware/, still exported from me.routes, rejects a missing token', async () => {
  assert.equal(legacyRequireAuth, requireAuth);
  const res = await request(appWith(requireAuth({ authenticate: async () => ({ id: 1 }) }))).get('/x').expect(401);
  assert.equal(res.body.code, 'UNAUTHORIZED');
});

test('memoizeTtl: reuses the value, shares a pending call, does not cache a rejection', async () => {
  let calls = 0;
  const m = memoizeTtl(async () => { calls += 1; return calls; }, 60_000);
  const [x, y] = await Promise.all([m(), m()]);
  assert.equal(x, 1); assert.equal(y, 1); assert.equal(await m(), 1); assert.equal(calls, 1);

  let n = 0;
  const f = memoizeTtl(async () => { n += 1; if (n === 1) throw new Error('boom'); return 'ok'; }, 60_000);
  await assert.rejects(f(), /boom/);
  assert.equal(await f(), 'ok');

  const short = memoizeTtl(async () => { calls += 1; return calls; }, 1);
  const first = await short();
  await new Promise((r) => setTimeout(r, 10));
  assert.notEqual(await short(), first);
});
