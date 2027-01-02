// Premium carry-over is DISABLED (owner decision 31 Dec 2026): a member's Premium comes only from their own paid
// Auctions2.0 orders, never from auctionhub_users.account_type / plan_expiry_date or AuctionBank's `users`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSessionRepository } from '../src/auth/session.repository.js';

const MEMBER = { id: 1, email: 'm@example.invalid', passwordHash: 'x', fullName: 'M', phone: null, role: 'USER', accountType: 'PREMIUM',
  planExpiry: '2030-01-01 00:00:00', blocked: 0, failedAttempt: 0, lockTimeSet: 0, locked: 0, emailVerified: 1, createdAt: '2026-12-30 10:00:00' };

function fakePool(order) {
  const calls = [];
  return { calls, getPool: () => ({ query: async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM auctionhub_payment_orders/.test(sql)) return [[order]];
    if (/FROM auctionhub_users/.test(sql)) return [[{ ...MEMBER }]];
    return [[]];
  } }) };
}

test('a stored PREMIUM account type gives nothing without a running paid order', async () => {
  const f = fakePool({ running: 0, endsAt: null });
  const u = await createSessionRepository(f.getPool, { paidModesFor: () => ['live', 'test'] }).findUserById(1);
  assert.equal(u.accountType, 'FREE');
  assert.equal(u.planExpiry, null);
  for (const { sql } of f.calls) assert.doesNotMatch(sql, /\bFROM users\b|\bJOIN users\b/, 'AuctionBank users is never read');
});

test('a running paid Auctions2.0 order gives Premium until its latest end', async () => {
  const f = fakePool({ running: 1, endsAt: '2027-03-31 10:00:00.000000' });
  const u = await createSessionRepository(f.getPool, { paidModesFor: () => ['live', 'test'] }).findUserById(1);
  assert.equal(u.accountType, 'PREMIUM');
  assert.equal(u.planExpiry, '2027-03-31 10:00:00');
});

test('a paid order that has not started yet does not give Premium now', async () => {
  const f = fakePool({ running: 0, endsAt: '2027-06-30 10:00:00' });
  const u = await createSessionRepository(f.getPool).findUserById(1);
  assert.equal(u.accountType, 'FREE');
});

test('no source file reads AuctionBank users for Premium any more', () => {
  for (const file of ['../src/payments/payments.repository.js', '../src/auth/session.repository.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /otherPremiumVerified|FROM users\b/, file);
  }
});
