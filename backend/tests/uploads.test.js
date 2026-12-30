// /uploads: read-only static files, on only when UPLOADS_DIR is an existing folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'uploads-'));
writeFileSync(path.join(dir, 'a1b2.jpg'), 'JPEGDATA');
writeFileSync(path.join(dir, 'notice.pdf'), '%PDF-1.4');
writeFileSync(path.join(dir, 'c3d4_kia-sonet.avif'), 'AVIF');
writeFileSync(path.join(dir, 'page.html'), '<script>alert(1)</script>');
writeFileSync(path.join(dir, 'icon.svg'), '<svg onload="alert(1)"/>');
writeFileSync(path.join(dir, 'x.crdownload'), 'partial');
writeFileSync(path.join(dir, 'secret.env'), 'DB_PASSWORD=x');
writeFileSync(path.join(dir, '.hidden.jpg'), 'x');
mkdirSync(path.join(dir, 'sub')); writeFileSync(path.join(dir, 'sub', 'deep.jpg'), 'x');
const outside = mkdtempSync(path.join(tmpdir(), 'outside-'));
writeFileSync(path.join(outside, 'outside.jpg'), 'OUTSIDE');
let symlinks = true;
try {
  symlinkSync(path.join(outside, 'outside.jpg'), path.join(dir, 'link.jpg'));
  symlinkSync(path.join(dir, 'a1b2.jpg'), path.join(dir, 'inside-link.jpg'));
} catch { symlinks = false; } // Windows without symlink rights: those cases are skipped

for (const k of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[k];
process.env.UPLOADS_DIR = dir;
process.env.PREMIUM_ACCESS_REQUIRED = 'false'; // the plain file server; notice protection has its own tests below
const { default: app } = await import('../src/app.js');

let server; let base;
before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(() => new Promise((r) => server.close(() => { rmSync(dir, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); r(); })));

test('serves an image and a PDF with the right type, cross-origin readable and cacheable', async () => {
  const img = await fetch(`${base}/uploads/a1b2.jpg`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal(img.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.match(img.headers.get('cache-control') ?? '', /max-age=604800/);
  assert.equal(await img.text(), 'JPEGDATA');
  const pdf = await fetch(`${base}/uploads/notice.pdf`, { method: 'HEAD' });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const csp = pdf.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /script-src/);
  assert.equal(pdf.headers.get('x-content-type-options'), 'nosniff');
  const avif = await fetch(`${base}/uploads/c3d4_kia-sonet.avif`);
  assert.equal(avif.status, 200);
  assert.equal(avif.headers.get('content-type'), 'image/avif');
});

test('other extensions, dotfiles, sub-folders, traversal and listings are a JSON 404', async () => {
  const rel = path.relative(dir, path.join(outside, 'outside.jpg')).split(path.sep).join('/');
  for (const p of [
    '/uploads/secret.env', '/uploads/.hidden.jpg', '/uploads/page.html', '/uploads/icon.svg', '/uploads/x.crdownload', '/uploads/.env', '/uploads/sub/deep.jpg', '/uploads/sub%2Fdeep.jpg',
    '/uploads/..%2Foutside.jpg', '/uploads/%2e%2e/outside.jpg', '/uploads/%2e%2e%2foutside.jpg',
    `/uploads/${encodeURIComponent(rel)}`, '/uploads/..%5C..%5Coutside.jpg', '/uploads/a%5Cb.jpg',
    '/uploads/%E0%A4%A.jpg', '/uploads/', '/uploads', '/uploads/missing.jpg',
  ]) {
    const res = await fetch(base + p);
    assert.equal(res.status, 404, p);
    assert.match(res.headers.get('content-type') ?? '', /json/, p);
  }
});

test('writes are refused', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = await fetch(`${base}/uploads/a1b2.jpg`, { method, body: method === 'DELETE' ? undefined : 'x' });
    assert.equal(res.status, 405, method);
  }
});

test('symlinks: one pointing outside UPLOADS_DIR is refused; one pointing inside is served', { skip: !symlinks && 'no symlink rights' }, async () => {
  const out = await fetch(`${base}/uploads/link.jpg`);
  assert.equal(out.status, 404);
  assert.notEqual(await out.text(), 'OUTSIDE');
  assert.equal((await fetch(`${base}/uploads/inside-link.jpg`)).status, 200);
});

test('Premium notices: a PDF or video opens only with a signed, unexpired link for that file; photos stay public', async () => {
  const { default: express } = await import('express');
  const { uploadsRouter } = await import('../src/media/uploads.js');
  const { NOTICE_LINK_SECONDS, noticeLinkValid, signNoticeUrl } = await import('../src/media/signedUploads.js');
  const saved = process.env.JWT_ACCESS_SECRET; process.env.JWT_ACCESS_SECRET = 'n'.repeat(48);
  writeFileSync(path.join(dir, 'other.pdf'), '%PDF-other');
  const a = express(); a.use('/uploads', uploadsRouter(dir, { noticesSigned: true, classify: async () => 'photo' }));
  const s = await new Promise((r) => { const x = a.listen(0, () => r(x)); });
  const at = `http://127.0.0.1:${s.address().port}`;
  try {
    const link = signNoticeUrl(`${at}/uploads/notice.pdf`, { required: true });
    const good = await fetch(link);
    assert.equal(good.status, 200); assert.equal(good.headers.get('cache-control'), 'private, no-store'); await good.text();
    for (const bad of [`${at}/uploads/notice.pdf`, link.replace('notice.pdf', 'other.pdf'), link.replace(/exp=\d+/, 'exp=9999999999'), link.replace(/sig=./, 'sig=g'),
      signNoticeUrl(`${at}/uploads/notice.pdf`, { required: true, now: Date.now() - (NOTICE_LINK_SECONDS + 5) * 1000 })]) {
      const r = await fetch(bad); assert.equal(r.status, 403, bad); assert.equal((await r.json()).code, bad.includes('sig=') ? 'NOTICE_LINK_EXPIRED' : 'NOTICE_LINK_REQUIRED');
    }
    const img = await fetch(`${at}/uploads/a1b2.jpg`); assert.equal(img.status, 200); await img.text();
    assert.equal(signNoticeUrl(`${at}/uploads/notice.pdf`, { required: false }), `${at}/uploads/notice.pdf`, 'switch off: links unchanged');
    assert.equal(signNoticeUrl('https://elsewhere.example/x/notice.pdf', { required: true }), 'https://elsewhere.example/x/notice.pdf');
    process.env.JWT_ACCESS_SECRET = ''; assert.equal(noticeLinkValid('notice.pdf', Object.fromEntries(new URL(link).searchParams)), false, 'no secret: closed, not open');
  } finally { if (saved === undefined) delete process.env.JWT_ACCESS_SECRET; else process.env.JWT_ACCESS_SECRET = saved; s.closeAllConnections(); await new Promise((r) => s.close(r)); }
});
