// Sale notices that are pictures, and what the public list may reveal about finished auctions. No database.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';

for (const k of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'PREMIUM_ACCESS_REQUIRED']) delete process.env[k];
process.env.JWT_ACCESS_SECRET = 'n'.repeat(48);
process.env.MEDIA_BASE_URL = 'http://media.test';
const { createNoticeIndex, uploadName } = await import('../src/media/noticeIndex.js');
const { uploadsRouter } = await import('../src/media/uploads.js');
const { signNoticeUrl, withSignedNotices } = await import('../src/media/signedUploads.js');
const { toCard, toDetail } = await import('../src/utils/auctionMapper.js');
const { buildListQuery } = await import('../src/services/auctionQuery.js');
const { createCatalogService } = await import('../src/catalog/catalog.service.js');

const ROWS = [
  { u: '/uploads/Notice%20Scan.jpg', notice: 1 }, { u: 'https://host/uploads/scan.jpg?v=2', notice: 1 }, { u: '/uploads/both.png', notice: 1 },
  { u: '/uploads/both.png', notice: 0 }, { u: '/uploads/house.jpg', notice: 0 },
];

describe('which files are notices', () => {
  test('names are read from any kind of link', () => {
    assert.equal(uploadName('/uploads/A%20b.JPG'), 'a b.jpg'); assert.equal(uploadName('https://h/uploads/x.png?exp=1'), 'x.png');
    assert.equal(uploadName('https://h/other/x.png'), null); assert.equal(uploadName(null), null);
  });
  test('a file linked as a notice anywhere is a notice, also when it is used as a photo', async () => {
    const i = createNoticeIndex({ run: async () => ROWS });
    for (const [n, kind] of [['scan.jpg', 'notice'], ['SCAN.JPG', 'notice'], ['both.png', 'notice'], ['house.jpg', 'photo'], ['guess.jpg', 'unknown']]) assert.equal(await i.classify(n), kind, n);
  });
  test('kept for a minute; an unknown name looks again soon; an admin save looks at once', async () => {
    let t = 1e6; let reads = 0; let rows = ROWS;
    const i = createNoticeIndex({ run: async (sql) => { if (/FROM blogs/.test(sql)) throw new Error('no access'); reads += 1; return rows; }, now: () => t });
    await Promise.all([i.classify('house.jpg'), i.classify('scan.jpg')]); assert.equal(reads, 1);
    await i.classify('new.jpg'); assert.equal(reads, 1, 'not on every unknown name');
    rows = [...ROWS, { u: '/uploads/new.jpg', notice: 0 }]; t += 6000;
    assert.equal(await i.classify('new.jpg'), 'photo'); assert.equal(reads, 2);
    rows = [...rows, { u: '/uploads/new.jpg', notice: 1 }]; i.invalidate();
    assert.equal(await i.classify('new.jpg'), 'notice');
  });
  test('database down: refused at first; later the last known answer is kept', async () => {
    let down = true; let t = 1e6;
    const i = createNoticeIndex({ run: async () => { if (down) throw new Error('down'); return ROWS; }, now: () => t });
    await assert.rejects(i.classify('house.jpg'));
    down = false; assert.equal(await i.classify('scan.jpg'), 'notice');
    down = true; t += 120_000; assert.equal(await i.classify('scan.jpg'), 'notice');
  });
});

describe('/uploads while Premium is required', () => {
  const dir = mkdtempSync(path.join(tmpdir(), '.notice-'));
  for (const n of ['scan.jpg', 'both.png', 'house.jpg', 'guess.jpg', 'sale.pdf']) writeFileSync(path.join(dir, n), `DATA-${n}`);
  let server; let at; let down = false;
  before(() => new Promise((r) => {
    const i = createNoticeIndex({ run: async () => ROWS });
    const app = express();
    app.use('/uploads', uploadsRouter(dir, { noticesSigned: true, classify: (n) => (down ? Promise.reject(new Error('down')) : i.classify(n)) }));
    server = app.listen(0, () => { at = `http://127.0.0.1:${server.address().port}`; r(); });
  }));
  after(() => new Promise((r) => { server.closeAllConnections(); server.close(() => { rmSync(dir, { recursive: true, force: true }); r(); }); }));
  const get = async (u) => { const r = await fetch(u); return { status: r.status, body: await r.text(), h: r.headers }; };

  test('a picture notice needs a signed link; a listing photo does not; an unlinked file is not served', async () => {
    for (const p of ['scan.jpg', 'both.png', 'sale.pdf', '%73can.jpg']) {
      const r = await get(`${at}/uploads/${p}`);
      assert.equal(r.status, 403, p); assert.ok(!r.body.includes('DATA')); assert.equal(r.h.get('cache-control'), 'no-store');
    }
    assert.equal((await get(`${at}/uploads/house.jpg`)).body, 'DATA-house.jpg');
    assert.equal((await get(`${at}/uploads/guess.jpg`)).status, 404);
  });
  test('signed: opens, is not kept by shared caches, and can be downloaded; another file\'s signature does not fit', async () => {
    const link = signNoticeUrl(`${at}/uploads/scan.jpg`, { required: true });
    const r = await get(link); assert.equal(r.body, 'DATA-scan.jpg'); assert.equal(r.h.get('cache-control'), 'private, no-store');
    assert.match((await get(`${link}&download=1`)).h.get('content-disposition'), /attachment; filename="?scan\.jpg"?/);
    assert.equal((await get(link.replace('scan.jpg', 'both.png'))).status, 403);
  });
  test('the database cannot answer → 503, never the file', async () => {
    down = true; try { for (const n of ['scan.jpg', 'house.jpg']) { const r = await get(`${at}/uploads/${n}`); assert.equal(r.status, 503); assert.ok(!r.body.includes('DATA')); } } finally { down = false; }
  });
});

describe('listing data', () => {
  const row = { id: 1, title: 'Flat', image_url: '/uploads/scan.jpg', notice_url: '/uploads/scan.jpg', auction_date: null };
  test('a notice is never shown as a photo: card, main picture or gallery', () => {
    assert.equal(toCard(row, { isNotice: (u) => uploadName(u) === 'scan.jpg' }).image, null);
    const d = toDetail(row, { images: ['/uploads/house.jpg', '/uploads/extra.png'], notices: ['/uploads/extra.png'] });
    assert.equal(d.image, null); assert.deepEqual(d.gallery, ['http://media.test/uploads/house.jpg']);
    assert.ok(d.documents.length === 2 && d.documents.every((x) => !x.url.includes('sig=')), 'the mapper never signs');
    assert.ok(withSignedNotices(d, { required: true }).documents.every((x) => /[?&]sig=[0-9a-f]{64}/.test(x.url)));
  });
});

test('the admin auction page gets working (signed) notice links', async () => {
  const { createAdminService } = await import('../src/admin/admin.service.js');
  const row = { id: 1, title: 'Flat', image_url: null, notice_url: '/uploads/scan.jpg', is_active: 1 };
  const svc = createAdminService({ auctions: { findById: async () => ({ row, images: [], notices: [] }) }, users: {}, cfg: {} });
  const d = await svc.getAuction('1'); assert.equal(d.documents.length, 1); assert.match(d.documents[0].url, /[?&]sig=[0-9a-f]{64}/);
});

describe('finished auctions: prices and dates cannot be found out by filtering', () => {
  const now = '2026-12-29 10:00:00'; const F = { status: 'all' };
  const NOT_FINISHED = /COALESCE\(auction_date <= \? AND NOT .*, 0\) = 0/;
  test('price and date filters leave finished auctions out for the public, not for members', () => {
    for (const f of [{ minPrice: 0 }, { maxPrice: 5e6 }, { from: '2026-01-01' }, { to: '2026-01-31' }]) {
      const q = buildListQuery({ ...F, ...f }, { now, publicOnly: true });
      assert.match(q.where, NOT_FINISHED); assert.equal(q.params.length, (q.where.match(/\?/g) ?? []).length);
      assert.doesNotMatch(buildListQuery({ ...F, ...f }, { now }).where, NOT_FINISHED);
    }
    assert.doesNotMatch(buildListQuery(F, { now, publicOnly: true }).where, NOT_FINISHED, 'without them they stay listed');
  });
  test('sorting by price puts them last; the address is not searched', () => {
    const q = buildListQuery({ ...F, sort: 'price_asc', q: 'Plot 16' }, { now, publicOnly: true });
    assert.match(q.orderBy, /^\(CASE WHEN .* THEN NULL ELSE reserve_price END\) IS NULL/); assert.equal(q.orderParams.length, (q.orderBy.match(/\?/g) ?? []).length);
    assert.doesNotMatch(q.where, /location/); assert.match(buildListQuery({ ...F, q: 'Plot' }, { now }).where, /location/);
  });
  test('the price range shown with the filters ignores them', async () => {
    const seen = [];
    const run = async (sql, params) => { seen.push([sql, params]); return []; };
    const svc = (publicOnly) => createCatalogService({ run, now: () => now, cache: (_k, _t, f) => f(), filterOptions: async () => ({ cities: [] }), placeholders: async () => new Set(), publicOnly });
    await svc(true).facets({ status: 'past' });
    const [sql, params] = seen.find(([s]) => s.includes('minPrice'));
    assert.match(sql, /MIN\(\(CASE WHEN/); assert.equal(params.length, (sql.match(/\?/g) ?? []).length);
    seen.length = 0; await svc(false).facets({ status: 'past' }); assert.match(seen.find(([s]) => s.includes('minPrice'))[0], /MIN\(reserve_price\)/);
  });
});
