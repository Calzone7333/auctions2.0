// PATCH /api/me/profile: phone is optional. Omitted → the stored number is kept and never written.
// In-memory repository for the HTTP flow; a fake pool records the exact SQL for the repository checks.
// No database connection is opened anywhere in this file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createMeRouter } from '../src/auth/me.routes.js';
import { readAuthConfig } from '../src/auth/auth.config.js';
import { createSessionService } from '../src/auth/session.service.js';
import { createTokenService } from '../src/auth/token.service.js';
import { createSessionRepository } from '../src/auth/session.repository.js';
import { phoneVariants } from '../src/auth/account.repository.js';
import { profileSchema } from '../src/auth/auth.schemas.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const ORIGIN = 'http://localhost:5173';
const cfg = readAuthConfig({ NODE_ENV: 'test', CORS_ORIGIN: ORIGIN, JWT_ACCESS_SECRET: 'p'.repeat(48) });
const tokens = createTokenService(cfg);

/** Behaves like session.repository.js: phone_number changes only when a phone is passed. */
function memoryRepo() {
  const users = [
    { id: 1, email: 'asha@example.com', fullName: 'Asha R', phone: '+919876543210', passwordHash: '$2a$10$abcdefghijklmnopqrstuv', role: 'USER', accountType: 'FREE', blocked: false, locked: false, emailVerified: false },
    { id: 2, email: 'ravi@example.com', fullName: 'Ravi K', phone: '+919123456789', passwordHash: '$2a$10$abcdefghijklmnopqrstuv', role: 'USER', accountType: 'FREE', blocked: false, locked: false, emailVerified: true },
    { id: 3, email: 'new@example.com', fullName: 'New User', phone: null, passwordHash: '$2a$10$abcdefghijklmnopqrstuv', role: 'USER', accountType: 'FREE', blocked: false, locked: false, emailVerified: false },
  ];
  const calls = { updates: [], phoneChecks: [] };
  return {
    users, calls,
    findUserById: async (id) => users.find((u) => u.id === id) ?? null,
    phoneUsedByOther: async (userId, ten) => {
      calls.phoneChecks.push(ten);
      return users.some((u) => u.id !== userId && u.phone && phoneVariants(ten).includes(u.phone));
    },
    updateProfile: async (id, p) => {
      calls.updates.push(p);
      const u = users.find((x) => x.id === id);
      u.fullName = p.fullName;
      if (p.phone !== undefined) u.phone = `+91${p.phone}`;
    },
  };
}

async function setup() {
  const repo = memoryRepo();
  const sessionService = createSessionService({ cfg, repo, tokens, checkPrerequisites: async () => [], checkResetPrerequisites: async () => [] });
  const app = express();
  app.use(express.json());
  app.use('/api/me', createMeRouter({ cfg, sessionService, sessionRepo: repo, getPlaceholders: async () => new Set(), accountChangesEnabled: true /* dormant code; off in production */ }));
  app.use(errorHandler);
  const bearer = async (userId) => `Bearer ${await tokens.signAccess(repo.users.find((u) => u.id === userId))}`;
  const patch = async (userId, body) => request(app).patch('/api/me/profile').set('Authorization', await bearer(userId)).send(body);
  return { repo, patch };
}

describe('PATCH /api/me/profile with optional phone', () => {
  test('name update without phone → 200; stored phone preserved; no duplicate check; phone not passed to the repository', async () => {
    const { repo, patch } = await setup();
    const res = await patch(1, { fullName: 'Asha Raman' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.fullName, 'Asha Raman');
    assert.equal(res.body.data.phone, '+919876543210', 'existing phone kept');
    assert.deepEqual(repo.calls.updates, [{ fullName: 'Asha Raman' }]);
    assert.equal('phone' in repo.calls.updates[0], false);
    assert.deepEqual(repo.calls.phoneChecks, []);
  });

  test('a blank phone is treated as omitted (stored phone preserved, never cleared)', async () => {
    const { repo, patch } = await setup();
    const res = await patch(1, { fullName: 'Asha Raman', phone: '   ' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(repo.users[0].phone, '+919876543210');
    assert.deepEqual(repo.calls.updates, [{ fullName: 'Asha Raman' }]);
  });

  test('a user with no phone can change their name (phone stays NULL)', async () => {
    const { repo, patch } = await setup();
    const res = await patch(3, { fullName: 'New Person' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.phone, null);
    assert.equal(repo.users[2].phone, null);
  });

  test('name and phone together → both saved, phone normalised to +91XXXXXXXXXX', async () => {
    const { repo, patch } = await setup();
    const res = await patch(3, { fullName: 'New Person', phone: '+91 98450-12345' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.phone, '+919845012345');
    assert.deepEqual(repo.calls.updates, [{ fullName: 'New Person', phone: '9845012345' }]);
    assert.deepEqual(repo.calls.phoneChecks, ['9845012345']);
  });

  test('invalid phone → 400 on the phone field; nothing written', async () => {
    const { repo, patch } = await setup();
    for (const bad of ['12345', '5876543210', 'abcdefghij', '+1 9876543210']) {
      const res = await patch(1, { fullName: 'Asha Raman', phone: bad });
      assert.equal(res.status, 400, bad);
      assert.equal(res.body.code, 'VALIDATION_ERROR');
      assert.ok(res.body.details.some((d) => d.field === 'phone' && /10-digit/.test(d.issue)), bad);
    }
    assert.deepEqual(repo.calls.updates, []);
    assert.equal(repo.users[0].phone, '+919876543210');
  });

  test('phone already used by another account → 409 PHONE_IN_USE; nothing written', async () => {
    const { repo, patch } = await setup();
    const res = await patch(1, { fullName: 'Asha Raman', phone: '91234 56789' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'PHONE_IN_USE');
    assert.deepEqual(repo.calls.updates, []);
    assert.equal(repo.users[0].phone, '+919876543210');
    assert.equal(repo.users[0].fullName, 'Asha R');
  });

  test('keeping your own number is not a duplicate', async () => {
    const { patch } = await setup();
    const res = await patch(1, { fullName: 'Asha Raman', phone: '9876543210' });
    assert.equal(res.status, 200);
  });

  test('other profile rules are unchanged: name required and validated, unknown fields rejected', async () => {
    const { repo, patch } = await setup();
    assert.equal((await patch(1, {})).status, 400);
    assert.equal((await patch(1, { phone: '9876543210' })).status, 400, 'fullName still required');
    assert.equal((await patch(1, { fullName: 'A' })).status, 400, 'too short');
    assert.equal((await patch(1, { fullName: '<script>' })).status, 400, 'bad characters');
    for (const extra of [{ email: 'x@y.co' }, { role: 'ADMIN' }, { phone_number: '9876543210' }]) {
      const res = await patch(1, { fullName: 'Asha Raman', ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
    }
    assert.equal((await patch(1, { fullName: 'Asha Raman', phone: 9876543210 })).status, 400, 'phone must be text');
    assert.deepEqual(repo.calls.updates, []);
  });
});

describe('profileSchema', () => {
  test('phone optional; blank → undefined; valid → 10 digits', () => {
    assert.deepEqual(profileSchema.parse({ fullName: ' Asha   Raman ' }), { fullName: 'Asha Raman' });
    assert.equal(profileSchema.parse({ fullName: 'Asha', phone: '' }).phone, undefined);
    assert.equal(profileSchema.parse({ fullName: 'Asha', phone: '098765 43210' }).phone, '9876543210');
    assert.equal(profileSchema.safeParse({ fullName: 'Asha', phone: null }).success, false, 'null is not "omitted"');
  });
});

describe('session repository SQL for updateProfile', () => {
  const recordingPool = () => {
    const sql = [];
    return { sql, getPool: () => ({ query: async (s, p) => { sql.push({ s: s.replace(/\s+/g, ' '), p }); return [{ affectedRows: 1 }]; } }) };
  };

  test('without phone: phone_number is not named in the UPDATE', async () => {
    const { sql, getPool } = recordingPool();
    await createSessionRepository(getPool).updateProfile(7, { fullName: 'Asha Raman' });
    assert.equal(sql.length, 1);
    assert.equal(sql[0].s, 'UPDATE auctionhub_users SET full_name = ?, updated_at = NOW(6) WHERE id = ?');
    assert.deepEqual(sql[0].p, ['Asha Raman', 7]);
    assert.doesNotMatch(sql[0].s, /phone/);
  });

  test('with phone: same parameterised UPDATE and +91 format as before', async () => {
    const { sql, getPool } = recordingPool();
    await createSessionRepository(getPool).updateProfile(7, { fullName: 'Asha Raman', phone: '9876543210' });
    assert.equal(sql[0].s, 'UPDATE auctionhub_users SET full_name = ?, phone_number = ?, updated_at = NOW(6) WHERE id = ?');
    assert.deepEqual(sql[0].p, ['Asha Raman', '+919876543210', 7]);
  });
});
