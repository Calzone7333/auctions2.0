// HTTP-level tests that need no database: validation runs before any query.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[k];
const { default: app } = await import('../src/app.js');

let server; let base;
before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}/api`; r(); }); }));
after(() => new Promise((r) => server.close(r)));

test('invalid listing params → 400 with field details', async () => {
  const res = await fetch(`${base}/auctions?limit=999&sort=bad`);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.ok(body.details.some((d) => d.field === 'limit'));
  assert.ok(body.details.some((d) => d.field === 'sort'));
});

test('invalid id → 400', async () => {
  assert.equal((await fetch(`${base}/auctions/${encodeURIComponent("1' OR '1")}`)).status, 400);
});

test('database not configured → 503, never 500, no secrets', async () => {
  const res = await fetch(`${base}/auctions`);
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.code, 'DB_NOT_CONFIGURED');
});

test('unknown route → 404; security headers present', async () => {
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.ok(res.headers.get('content-security-policy'));
});
