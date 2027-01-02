// ADMIN_UPLOADS_DIR is served read-only at /uploads next to UPLOADS_DIR (app.js), with the same rules as media/uploads.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'admin-upload-serve-'));
const legacy = path.join(root, 'legacy'); const own = path.join(root, 'own');
mkdirSync(legacy); mkdirSync(own);
writeFileSync(path.join(legacy, 'old.jpg'), 'OLD');
writeFileSync(path.join(own, '0b7c2f0e-1111-4222-8333-944455556666.jpg'), 'NEW');
writeFileSync(path.join(own, '.part-abc'), 'PARTIAL');
writeFileSync(path.join(own, 'page.html'), '<script>alert(1)</script>');

for (const k of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[k];
process.env.UPLOADS_DIR = legacy;
process.env.ADMIN_UPLOADS_DIR = own;
process.env.PREMIUM_ACCESS_REQUIRED = 'false'; // the plain file server; notice signing has its own tests
const { default: app } = await import('../src/app.js');
const { default: request } = await import('supertest');
after(() => rmSync(root, { recursive: true, force: true }));

test('both folders are served at /uploads; the uploaded file keeps the read-only headers', async () => {
  const oldRes = await request(app).get('/uploads/old.jpg');
  assert.equal(oldRes.status, 200);
  const res = await request(app).get('/uploads/0b7c2f0e-1111-4222-8333-944455556666.jpg');
  assert.equal(res.status, 200);
  assert.equal(res.body.toString(), 'NEW');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.match(res.headers['content-security-policy'], /default-src 'none'/);
});

test('temporary files, other types and writes are not served', async () => {
  assert.equal((await request(app).get('/uploads/.part-abc')).status, 404);
  assert.equal((await request(app).get('/uploads/page.html')).status, 404);
  assert.equal((await request(app).get('/uploads/missing.jpg')).status, 404);
  assert.equal((await request(app).post('/uploads/x.jpg').send('x')).status, 405);
});
