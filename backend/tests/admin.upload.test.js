// Admin photo/notice uploads (src/admin/admin.upload.js): who may upload, what is accepted, where files land.
// Fake session and writer check; real files in a temporary folder; no database connection is opened.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createAdminRouter } from '../src/admin/admin.routes.js';
import { readDevPreviewConfig } from '../src/admin/devPreview.js';
import { readAdminAuthConfig } from '../src/adminAuth/adminAuth.config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { createUploadStore, detectType, pdfProblem, readUploadConfig, UPLOAD_RULES } from '../src/admin/admin.upload.js';

const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(43);
const ADMINS = {
  'admin-token': { id: 7, email: 'ops@example.invalid', fullName: 'Ops', role: 'ADMIN' },
  'viewer-token': { id: 9, email: 'viewer@example.invalid', fullName: 'Viewer', role: 'VIEWER' },
};
const adminAuthService = {
  authenticate: async (token) => {
    if (!ADMINS[token]) throw Object.assign(new Error('bad'), { status: 401, code: 'ADMIN_SESSION_EXPIRED' });
    return { admin: ADMINS[token], mustChangePassword: false, session: {} };
  },
};

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(40)]);
const AVIF = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavif'), Buffer.alloc(40)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
const HTML = Buffer.from('<!DOCTYPE html><script>alert(1)</script>');

let root; let own; let legacy;
before(() => {
  root = mkdtempSync(path.join(tmpdir(), 'admin-upload-'));
  own = path.join(root, 'own'); legacy = path.join(root, 'legacy');
  mkdirSync(own); mkdirSync(legacy);
});
after(() => rmSync(root, { recursive: true, force: true }));

function makeApp({ writesApproved = true, writerProblems = [], store } = {}) {
  const audits = [];
  const a = express();
  a.use(express.json({ limit: '10kb' }));
  a.use('/api/admin', createAdminRouter({
    adminAuthService, adminAuthCfg: readAdminAuthConfig({ CORS_ORIGIN: ORIGIN }),
    adminCfg: { isProd: false, panelApproved: true, userDirectoryApproved: false, writesApproved },
    adminService: {}, insightsService: { adminTableExists: async () => false }, checks: { registration: async () => [], passwordReset: async () => [] },
    devPreviewCfg: readDevPreviewConfig({}), devAdminService: {}, writeService: {}, writerCheck: async () => writerProblems,
    mediaHosts: [], log: () => {}, audit: (e) => audits.push(e),
    uploadStore: store ?? createUploadStore({ dir: own, legacyDir: legacy }),
  }));
  a.use(errorHandler);
  return { app: a, audits };
}

const upload = (app, kind, body, type, { token = 'admin-token', csrf = true, origin = ORIGIN, query = '' } = {}) => {
  let r = request(app).post(`/api/admin/uploads/${kind}${query}`).set('Cookie', [`ah_admin=${token}`, ...(csrf ? [`ah_csrf=${CSRF}`] : [])]);
  if (csrf) r = r.set('X-CSRF-Token', CSRF);
  if (origin) r = r.set('Origin', origin);
  if (type) r = r.set('Content-Type', type);
  return r.send(body);
};
const files = () => readdirSync(own);

describe('file type detection', () => {
  test('reads the type from the first bytes', () => {
    assert.equal(detectType(JPG), 'jpg');
    assert.equal(detectType(PNG), 'png');
    assert.equal(detectType(WEBP), 'webp');
    assert.equal(detectType(AVIF), 'avif');
    assert.equal(detectType(GIF), 'gif');
    assert.equal(detectType(PDF), 'pdf');
    assert.equal(detectType(SVG), null);
    assert.equal(detectType(HTML), null);
    assert.equal(detectType(Buffer.from('short')), null);
  });
  test('PDFs: complete, and no scripts, launch actions or attached files', () => {
    assert.equal(pdfProblem(PDF), null);
    assert.match(pdfProblem(Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n')), /incomplete/);
    for (const k of ['/JavaScript', '/JS', '/Launch', '/EmbeddedFiles', '/EmbeddedFile', '/RichMedia', '/XFA']) {
      assert.match(pdfProblem(Buffer.from(`%PDF-1.7\n<< /OpenAction << ${k} (x) >> >>\n%%EOF`, 'latin1')), /scripts/, k);
    }
    assert.equal(pdfProblem(Buffer.from('%PDF-1.7\n<< /JSansFont 1 >>\n%%EOF', 'latin1')), null, 'a longer name that merely starts with JS is fine');
  });
});

describe('the upload folder', () => {
  test('unset, relative, missing → reasons; nothing is created', async () => {
    assert.deepEqual(readUploadConfig({}), { dir: '', legacyDir: '' });
    assert.match((await createUploadStore({ dir: '' }).problems())[0], /not set/);
    assert.match((await createUploadStore({ dir: 'relative/dir' }).problems())[0], /absolute/);
    assert.match((await createUploadStore({ dir: path.join(root, 'missing') }).problems())[0], /does not exist/);
  });
  test('must be separate from UPLOADS_DIR (the previous site\'s files): same, inside, or containing it are refused', async () => {
    assert.match((await createUploadStore({ dir: legacy, legacyDir: legacy }).problems())[0], /separate folder/);
    const sub = path.join(legacy, 'sub'); mkdirSync(sub, { recursive: true });
    assert.match((await createUploadStore({ dir: sub, legacyDir: legacy }).problems())[0], /separate folder/);
    assert.match((await createUploadStore({ dir: root, legacyDir: legacy }).problems())[0], /separate folder/);
    assert.deepEqual(await createUploadStore({ dir: own, legacyDir: legacy }).problems(), []);
  });
});

describe('who may upload, and in what order the checks run', () => {
  test('no session → 401; VIEWER → 403; bad CSRF/Origin → 403; nothing is written', async () => {
    const { app } = makeApp();
    assert.equal((await request(app).post('/api/admin/uploads/images').set('Content-Type', 'image/jpeg').send(JPG)).status, 401);
    assert.equal((await upload(app, 'images', JPG, 'image/jpeg', { token: 'viewer-token' })).body.code, 'ADMIN_WRITE_FORBIDDEN');
    assert.equal((await upload(app, 'images', JPG, 'image/jpeg', { csrf: false })).body.code, 'CSRF_INVALID');
    assert.equal((await upload(app, 'images', JPG, 'image/jpeg', { origin: 'https://evil.example' })).body.code, 'ORIGIN_NOT_ALLOWED');
    assert.deepEqual(files(), []);
  });
  test('ADMIN_WRITES_APPROVED off → 503; writer account not ready → 503; folder not set → 503 ADMIN_UPLOADS_NOT_CONFIGURED', async () => {
    assert.equal((await upload(makeApp({ writesApproved: false }).app, 'images', JPG, 'image/jpeg')).body.code, 'ADMIN_WRITES_DISABLED');
    assert.equal((await upload(makeApp({ writerProblems: ['x'] }).app, 'images', JPG, 'image/jpeg')).body.code, 'ADMIN_WRITER_UNAVAILABLE');
    const res = await upload(makeApp({ store: createUploadStore({ dir: '' }) }).app, 'images', JPG, 'image/jpeg');
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ADMIN_UPLOADS_NOT_CONFIGURED');
    const same = await upload(makeApp({ store: createUploadStore({ dir: legacy, legacyDir: legacy }) }).app, 'images', JPG, 'image/jpeg');
    assert.equal(same.body.code, 'ADMIN_UPLOADS_NOT_CONFIGURED');
    assert.deepEqual(readdirSync(legacy).filter((n) => n !== 'sub'), [], 'the previous site\'s folder is never written');
    assert.deepEqual(files(), []);
  });
  test('unknown kind → 400; query string → 400; DELETE → 405', async () => {
    const { app } = makeApp();
    assert.equal((await upload(app, 'videos', JPG, 'image/jpeg')).status, 400);
    assert.equal((await upload(app, 'images', JPG, 'image/jpeg', { query: '?name=x.jpg' })).status, 400);
    const del = await request(app).delete('/api/admin/uploads/images').set('Cookie', ['ah_admin=admin-token']);
    assert.equal(del.status, 405);
    assert.deepEqual(files(), []);
  });
});

describe('what is accepted', () => {
  test('every allowed type is stored under a new random name with the detected extension, and audited', async () => {
    const { app, audits } = makeApp();
    for (const [kind, buf, type, ext] of [['images', JPG, 'image/jpeg', 'jpg'], ['images', PNG, 'image/png', 'png'], ['images', WEBP, 'image/webp', 'webp'],
      ['images', AVIF, 'image/avif', 'avif'], ['images', GIF, 'image/gif', 'gif'], ['notices', PDF, 'application/pdf', 'pdf'], ['notices', JPG, 'image/jpg', 'jpg']]) {
      const res = await upload(app, kind, buf, type);
      assert.equal(res.status, 201, `${kind} ${type}: ${JSON.stringify(res.body)}`);
      const { url, name, size } = res.body.data;
      assert.match(name, new RegExp(`^[0-9a-f-]{36}\\.${ext}$`));
      assert.equal(url, `/uploads/${name}`);
      assert.equal(size, buf.length);
      assert.deepEqual(readFileSync(path.join(own, name)), buf);
    }
    assert.equal(files().filter((n) => n.startsWith('.')).length, 0, 'no temporary files left');
    assert.equal(audits.length, 7);
    assert.deepEqual(Object.keys(audits[0]).sort(), ['action', 'adminId', 'at', 'fields', 'key', 'role', 'table']);
    assert.equal(audits[0].action, 'uploads.images.add');
    assert.equal(audits[5].action, 'uploads.notices.add');
  });

  test('refused: SVG, HTML, no or unknown Content-Type, contents that don\'t match the type, wrong kind, empty, compressed', async () => {
    const { app } = makeApp();
    const before = files().length;
    const cases = [
      ['images', SVG, 'image/svg+xml', 415], ['images', HTML, 'text/html', 415], ['images', JPG, undefined, 415],
      ['images', JPG, 'application/octet-stream', 415], ['images', HTML, 'image/jpeg', 415], ['images', PNG, 'image/jpeg', 415],
      ['images', PDF, 'application/pdf', 415], ['notices', GIF, 'image/gif', 415], ['notices', AVIF, 'image/avif', 415],
      ['images', Buffer.alloc(0), 'image/jpeg', 400],
    ];
    for (const [kind, buf, type, status] of cases) {
      const res = await upload(app, kind, buf, type);
      assert.equal(res.status, status, `${kind} ${type}: ${JSON.stringify(res.body)}`);
    }
    const gz = await request(app).post('/api/admin/uploads/images').set('Cookie', ['ah_admin=admin-token', `ah_csrf=${CSRF}`]).set('X-CSRF-Token', CSRF)
      .set('Origin', ORIGIN).set('Content-Type', 'image/jpeg').set('Content-Encoding', 'gzip').send(JPG);
    assert.equal(gz.status, 415);
    assert.equal(gz.body.code, 'UPLOAD_ENCODING_UNSUPPORTED');
    assert.equal(files().length, before);
  });

  test('size limits: photos 5 MB, notices 15 MB → 413 UPLOAD_TOO_LARGE, nothing written', async () => {
    const { app } = makeApp();
    const before = files().length;
    const big = Buffer.concat([JPG, Buffer.alloc(UPLOAD_RULES.images.maxBytes)]);
    const res = await upload(app, 'images', big, 'image/jpeg');
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'UPLOAD_TOO_LARGE');
    assert.match(res.body.message, /5 MB/);
    const ok = await upload(app, 'notices', big, 'image/jpeg'); // same file is within the notice limit
    assert.equal(ok.status, 201);
    assert.equal(files().length, before + 1);
  });

  test('PDFs with scripts or that are cut off → 422 UPLOAD_PDF_REFUSED', async () => {
    const { app } = makeApp();
    const before = files().length;
    const js = await upload(app, 'notices', Buffer.from('%PDF-1.7\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\n%%EOF', 'latin1'), 'application/pdf');
    assert.equal(js.status, 422);
    assert.equal(js.body.code, 'UPLOAD_PDF_REFUSED');
    assert.equal((await upload(app, 'notices', Buffer.from('%PDF-1.7\nno end marker here'), 'application/pdf')).status, 422);
    assert.equal(files().length, before);
  });
});

describe('/session tells the panel whether uploads are available', () => {
  test('features.uploads true only with writes approved, a write role, the writer ready and the folder set', async () => {
    const get = async (opts, token = 'admin-token') => (await request(makeApp(opts).app).get('/api/admin/session').set('Cookie', [`ah_admin=${token}`])).body.data.features.uploads;
    assert.equal(await get({}), true);
    assert.equal(await get({ store: createUploadStore({ dir: '' }) }), false);
    assert.equal(await get({ writesApproved: false }), false);
    assert.equal(await get({ writerProblems: ['x'] }), false);
    assert.equal(await get({}, 'viewer-token'), false);
  });
});
