// Login-gated auction details: GET /auctions/:id (public, preview while the gate is on) and GET /auctions/:id/full
// (signed in). Real JWTs and the real session service; the auction loader and user repository are in memory.
// No database connection is opened anywhere in this file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAuctionRouter } from '../src/routes/auction.routes.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { createSessionService } from '../src/auth/session.service.js';
import { createTokenService } from '../src/auth/token.service.js';
import { createDetailsGate } from '../src/services/detailsGate.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { summarize, toPreview, SUMMARY_MAX } from '../src/utils/auctionMapper.js';

const cfg = readAuthConfig({ NODE_ENV: 'test', JWT_ACCESS_SECRET: 'k'.repeat(48) });
const tokens = createTokenService(cfg);
const users = [
  { id: 7, email: 'asha@example.com', passwordHash: '$2a$10$abcdefghijklmnopqrstuv', role: 'USER', blocked: false, locked: false, emailVerified: true },
  { id: 8, email: 'off@example.com', passwordHash: '$2a$10$abcdefghijklmnopqrstuv', role: 'USER', blocked: true, locked: false, emailVerified: true },
];

const LONG = `${'Residential flat on the second floor with covered car park and lift access. '.repeat(6)}End.`;
const FULL = {
  id: 3202, propertyId: 'STAT1', title: 'Flat in Kattupakkam', category: { slug: 'apartments', name: 'Apartments & Flats' },
  propertyType: 'Flat', city: 'Chennai', locality: 'Kattupakkam', bankName: 'State Bank Of India',
  reservePrice: 4500000, emdAmount: 450000, auctionDate: '2027-01-10T11:00:00+05:30', auctionTimeKnown: true,
  auctionEndDate: null, status: 'upcoming', possession: 'physical', image: 'https://img/1.webp',
  description: LONG, location: 'Plot 16, Ganapathy Nagar', area: '950 sq.ft', bidIncrement: 10000,
  emdLastDate: '2027-01-09T17:00:00+05:30', emdLastTimeKnown: true, inspectionDate: null,
  bankContactDetails: null, bankContactWithheld: true,
  gallery: ['https://img/1.webp', 'https://img/2.webp'], documents: [{ url: 'https://doc/n.pdf', type: 'pdf' }],
  updatedAt: '2026-12-01T10:00:00+05:30',
};
const SPARSE = { ...FULL, id: 5, description: 'Vacant plot.', location: null, area: null, bidIncrement: null, emdLastDate: null, emdLastTimeKnown: false, gallery: ['https://img/1.webp'], documents: [] };
const LOCKED_KEYS = ['description', 'location', 'area', 'bidIncrement', 'emdLastDate', 'emdLastTimeKnown', 'inspectionDate', 'gallery', 'documents', 'bankContactDetails'];

function makeApp({ gate = false, signInReady = true, fullLimit } = {}) {
  const lookups = [];
  const sessionService = createSessionService({
    cfg, tokens,
    repo: { findUserById: async (id) => users.find((u) => u.id === id) ?? null },
    checkPrerequisites: async () => (signInReady ? [] : [{ code: 'AUTH_DB_USER_NOT_CONFIGURED', message: 'x' }]),
    checkResetPrerequisites: async () => [],
  });
  const app = express();
  app.use('/api/auctions', createAuctionRouter({
    getAuction: async (id) => { lookups.push(id); return [FULL, SPARSE].find((a) => String(a.id) === id || a.propertyId === id) ?? null; },
    isGateActive: async () => gate,
    sessionService,
    fullLimit,
  }));
  app.use(errorHandler);
  return { app, lookups };
}
const bearer = async (user = users[0]) => `Bearer ${await tokens.signAccess(user)}`;

describe('preview mapper', () => {
  test('summary is cut on a word boundary at most SUMMARY_MAX chars', () => {
    const { summary, truncated } = summarize(LONG);
    assert.ok(truncated);
    assert.ok(summary.length <= SUMMARY_MAX, `length ${summary.length}`);
    assert.ok(summary.endsWith('…'));
    assert.ok(LONG.startsWith(summary.slice(0, -1)));
    assert.match(summary.slice(0, -1), /\S$/);
    assert.deepEqual(summarize('Short text.'), { summary: 'Short text.', truncated: false });
    assert.deepEqual(summarize(null), { summary: null, truncated: false });
  });

  test('locked lists only fields that hold content the preview does not show', () => {
    assert.deepEqual(toPreview(FULL).locked, ['description', 'location', 'area', 'bidIncrement', 'emdLastDate', 'gallery', 'documents']);
    assert.deepEqual(toPreview(SPARSE).locked, []); // short description shown in full, only photo is the main one
    assert.deepEqual(toPreview({ ...FULL, bankContactDetails: 'Officer, 044-1234' }).locked.at(-1), 'bankContactDetails');
  });
});

describe('GET /auctions/:id (public)', () => {
  test('gate off: the full object, unchanged, plus access "full"', async () => {
    const res = await request(makeApp().app).get('/api/auctions/3202').expect(200);
    assert.deepEqual(res.body.data, { ...FULL, access: 'full' });
    assert.equal(res.headers['cache-control'], 'public, max-age=60');
  });

  test('gate on: preview without locked fields, even with a valid token', async () => {
    const res = await request(makeApp({ gate: true }).app).get('/api/auctions/3202').set('Authorization', await bearer()).expect(200);
    const d = res.body.data;
    assert.equal(d.access, 'preview');
    for (const k of LOCKED_KEYS) assert.equal(k in d, false, `${k} must be absent`);
    for (const k of ['title', 'city', 'locality', 'bankName', 'auctionDate', 'status', 'reservePrice', 'emdAmount', 'image', 'bankContactWithheld', 'updatedAt']) {
      assert.deepEqual(d[k], FULL[k], k);
    }
    assert.equal(d.summaryTruncated, true);
    assert.equal(d.galleryCount, 2);
    assert.equal(d.documentCount, 1);
    assert.ok(!JSON.stringify(d).includes('Ganapathy'), 'address text must not leak');
    assert.ok(!JSON.stringify(d).includes('doc/n.pdf'), 'document URL must not leak');
    assert.equal(res.headers['cache-control'], 'public, max-age=60');
  });

  test('id or propertyId; unknown id → 404 NOT_FOUND', async () => {
    const { app } = makeApp({ gate: true });
    assert.equal((await request(app).get('/api/auctions/STAT1').expect(200)).body.data.id, 3202);
    const res = await request(app).get('/api/auctions/999').expect(404);
    assert.deepEqual(res.body, { success: false, code: 'NOT_FOUND', message: 'Auction not found' });
  });
});

describe('GET /auctions/:id/full (signed in)', () => {
  test('valid token → full object, private no-store, Vary: Authorization', async () => {
    const res = await request(makeApp({ gate: true }).app).get('/api/auctions/3202/full').set('Authorization', await bearer()).expect(200);
    assert.deepEqual(res.body.data, { ...FULL, access: 'full' });
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.match(res.headers.vary, /Authorization/i);
  });

  test('works by propertyId; 404 body identical to the public one', async () => {
    const { app } = makeApp();
    const auth = await bearer();
    assert.equal((await request(app).get('/api/auctions/STAT1/full').set('Authorization', auth).expect(200)).body.data.id, 3202);
    const pub = await request(app).get('/api/auctions/999').expect(404);
    const full = await request(app).get('/api/auctions/999/full').set('Authorization', auth).expect(404);
    assert.deepEqual(full.body, pub.body);
  });

  test('no token, malformed, forged, expired → 401 before any database lookup', async () => {
    const { app, lookups } = makeApp();
    const forged = await createTokenService(readAuthConfig({ NODE_ENV: 'test', JWT_ACCESS_SECRET: 'z'.repeat(48) })).signAccess(users[0]);
    const expiredCfg = readAuthConfig({ NODE_ENV: 'test', JWT_ACCESS_SECRET: 'k'.repeat(48) });
    expiredCfg.jwt.accessTtlSec = -10;
    const expired = await createTokenService(expiredCfg).signAccess(users[0]);
    const cases = [[undefined, 'UNAUTHORIZED'], ['Bearer x', 'UNAUTHORIZED'], ['Basic abcdefghijklmnopqrstuvwxyz', 'UNAUTHORIZED'],
      [`Bearer ${forged}`, 'TOKEN_INVALID'], [`Bearer ${expired}`, 'TOKEN_EXPIRED']];
    for (const [header, code] of cases) {
      const r = request(app).get('/api/auctions/3202/full');
      if (header) r.set('Authorization', header);
      const res = await r.expect(401);
      assert.equal(res.body.code, code, String(header));
      assert.equal(res.headers['cache-control'], 'private, no-store');
      assert.equal(JSON.stringify(res.body).includes('Ganapathy'), false);
    }
    assert.deepEqual(lookups, []);
  });

  test('disabled account → 403; sign-in prerequisites missing → 503 AUTH_UNAVAILABLE', async () => {
    await request(makeApp().app).get('/api/auctions/3202/full').set('Authorization', await bearer(users[1])).expect(403);
    const res = await request(makeApp({ signInReady: false }).app).get('/api/auctions/3202/full').set('Authorization', await bearer()).expect(503);
    assert.equal(res.body.code, 'AUTH_UNAVAILABLE');
  });

  test('bad id → 400 without touching the database', async () => {
    const { app, lookups } = makeApp();
    await request(app).get(`/api/auctions/${encodeURIComponent("1' OR '1")}/full`).set('Authorization', await bearer()).expect(400);
    await request(app).get('/api/auctions/3202/full?x=1').set('Authorization', await bearer()).expect(400);
    assert.deepEqual(lookups, []);
  });

  test('per-user rate limit → 429 RATE_LIMITED', async () => {
    const { app } = makeApp({ fullLimit: 2 });
    const auth = await bearer();
    await request(app).get('/api/auctions/3202/full').set('Authorization', auth).expect(200);
    await request(app).get('/api/auctions/3202/full').set('Authorization', auth).expect(200);
    const res = await request(app).get('/api/auctions/3202/full').set('Authorization', auth).expect(429);
    assert.equal(res.body.code, 'RATE_LIMITED');
  });
});

describe('details gate', () => {
  test('off unless enabled AND sign-in prerequisites pass; a failing check keeps it off', async () => {
    let calls = 0;
    const ready = async () => { calls += 1; return []; };
    assert.equal(await createDetailsGate({ enabled: false, checkPrerequisites: ready })(), false);
    assert.equal(calls, 0);
    assert.equal(await createDetailsGate({ enabled: true, checkPrerequisites: ready })(), true);
    assert.equal(await createDetailsGate({ enabled: true, checkPrerequisites: async () => [{ code: 'JWT_SECRET_NOT_CONFIGURED' }] })(), false);
    assert.equal(await createDetailsGate({ enabled: true, checkPrerequisites: async () => { throw new Error('db down'); } })(), false);
  });

  test('result is cached between checks', async () => {
    let calls = 0;
    const gate = createDetailsGate({ enabled: true, checkPrerequisites: async () => { calls += 1; return []; } });
    await Promise.all([gate(), gate(), gate()]);
    await gate();
    assert.equal(calls, 1);
  });

  test('default wiring: DETAILS_LOGIN_GATE unset → off', async () => {
    const { env } = await import('../src/config/env.js');
    assert.equal(env.detailsLoginGate, false);
  });
});
