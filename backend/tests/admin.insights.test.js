// Read-only admin insights (src/admin/admin.insights.js): every statement is a SELECT, personal columns are never
// selected, and the shapes the panel receives. A recording fake stands in for the database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createInsightsRepository, createInsightsService, PAYMENT_COLUMNS } from '../src/admin/admin.insights.js';

const NOW = '2026-12-25 12:00:00';

/** Records every statement and answers from `answers` (first matching regex) or []. */
function recorder(answers = []) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    const hit = answers.find(([re]) => re.test(sql));
    return hit ? structuredClone(hit[1]) : [{}];
  };
  return { calls, query };
}

const ALL = async (repo) => {
  await repo.plans(NOW, '2027-01-24 12:00:00');
  await repo.paymentSummary();
  await repo.payments({ page: 2, limit: 10, sort: 'amount', order: 'asc', status: 'Created', from: '2026-02-01', to: '2026-03-31' });
  await repo.mediaSummary(['/uploads/placeholder.jpg']);
  await repo.mediaSummary([]);
  for (const has of ['all', 'gallery', 'notices', 'noPhoto', 'noNotice', 'none']) await repo.mediaList({ page: 1, limit: 5, has, listed: 'active', q: 'chennai' }, []);
  await repo.mediaList({ page: 1, limit: 5, has: 'none', listed: 'all' }, ['/uploads/p.jpg']);
  await repo.saved();
  await repo.legacySaved();
  await repo.memberPlans();
  await repo.blogs({ page: 1, limit: 5 });
  await repo.adminTableExists();
};

describe('SQL safety', () => {
  test('every statement is a single SELECT', async () => {
    const r = recorder([[/COUNT\(\*\) AS total FROM|COUNT\(id\) AS total FROM/, [{ total: 0 }]], [/information_schema/, [{ n: 0 }]]]);
    await ALL(createInsightsRepository(r.query));
    assert.ok(r.calls.length > 20);
    for (const { sql } of r.calls) {
      assert.match(sql.trim(), /^SELECT\b/i, sql);
      assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|RENAME|GRANT|REVOKE|LOCK|CALL|SET\s+@|INTO\s+OUTFILE)\b/i, sql);
      assert.ok(!sql.includes(';'), 'no statement separators');
    }
  });

  test('no personal or secret column is ever read', async () => {
    const r = recorder([[/COUNT\(\*\) AS total FROM|COUNT\(id\) AS total FROM/, [{ total: 0 }]], [/information_schema/, [{ n: 0 }]]]);
    await ALL(createInsightsRepository(r.query));
    for (const { sql } of r.calls) {
      assert.doesNotMatch(sql, /customer_name|customer_email|customer_phone|full_name|phone_number|password|token|\bemail\b|alert_city/i, sql);
    }
  });

  test('payments: user_id only as a yes/no or a distinct count; order id cut to 4 characters', async () => {
    assert.doesNotMatch(PAYMENT_COLUMNS, /(^|,)\s*user_id\s*(,|$)/);
    assert.match(PAYMENT_COLUMNS, /\(user_id IS NOT NULL\) AS linkedAccount/);
    assert.match(PAYMENT_COLUMNS, /RIGHT\(order_id, 4\)/);
    assert.doesNotMatch(PAYMENT_COLUMNS, /(^|[\s,])order_id\s*(,|$)/);
    assert.doesNotMatch(PAYMENT_COLUMNS, /(^|[\s,])payment_id\s*(,|$)/);
  });

  test('Auctions2.0 figures read only Auctions2.0 tables; AuctionBank tables only in their own, separate queries', async () => {
    const r = recorder([[/COUNT\(\*\) AS total FROM|COUNT\(id\) AS n FROM/, [{ total: 0, n: 0 }]]]);
    const repo = createInsightsRepository(r.query, { premiumModes: () => ['live', 'test'] });
    await repo.memberPlans(); await repo.saved();
    for (const { sql } of r.calls) {
      assert.doesNotMatch(sql, /\b(users|user_saved_auctions|payments)\b/, sql);
      assert.match(sql, /auctionhub_(users|payment_orders|saved_auctions)/, sql);
    }
    assert.ok(r.calls.some((c) => c.params.some((p) => Array.isArray(p) && p.join() === 'live,test')), 'the counted modes are a parameter');
    const legacy = recorder([[/user_saved_auctions/, [{ total: 0, accounts: 0 }]]]);
    await createInsightsRepository(legacy.query).legacySaved();
    assert.equal(legacy.calls.length, 1);
    assert.match(legacy.calls[0].sql, /^SELECT COUNT\(\*\) AS total, COUNT\(DISTINCT user_id\) AS accounts FROM user_saved_auctions$/);
  });

  test('users: aggregates only', async () => {
    const r = recorder();
    await createInsightsRepository(r.query).plans(NOW, NOW);
    for (const { sql } of r.calls) {
      assert.match(sql, /COUNT\(id\)/);
      assert.match(sql, /GROUP BY/);
    }
  });

  test('filters go into parameters, never into the SQL text', async () => {
    const r = recorder([[/COUNT/, [{ total: 0 }]]]);
    const repo = createInsightsRepository(r.query);
    await repo.payments({ page: 3, limit: 10, sort: 'createdAt', status: "x' OR 1=1", from: '2026-01-01' });
    await repo.mediaList({ page: 1, limit: 5, has: 'all', listed: 'all', q: "%' OR 1=1 -- " }, ["/x'y.jpg"]);
    for (const { sql } of r.calls) assert.doesNotMatch(sql, /OR 1=1|x'y/);
    assert.deepEqual(r.calls[0].params.slice(-2), [10, 20]);
    assert.ok(r.calls[0].params.includes("x' or 1=1"));
  });

  test('an empty placeholder list never produces IN ()', async () => {
    const r = recorder([[/COUNT\(\*\) AS total/, [{ total: 0 }]]]);
    const repo = createInsightsRepository(r.query);
    await repo.mediaSummary([]);
    await repo.mediaList({ page: 1, limit: 5, has: 'noPhoto', listed: 'all' }, []);
    for (const { sql } of r.calls) assert.doesNotMatch(sql, /IN \(\s*\)/);
  });
});

describe('service shapes', () => {
  const repo = {
    plans: async () => ({
      byType: [
        { t: 'FREE', n: 13, noExpiry: 13, current: 0, expired: 0, expiringSoon: 0 },
        { t: 'NOT_SET', n: 1, noExpiry: 1, current: 0, expired: 0, expiringSoon: 0 },
        { t: 'PREMIUM', n: 2, noExpiry: 0, current: 2, expired: 0, expiringSoon: 1 },
      ],
      byExpiryMonth: [{ m: '2027-01', n: 1 }, { m: '2027-06', n: 1 }],
    }),
    paymentSummary: async () => ({
      totals: { total: 29, amount: '3197100', withPaymentId: 0, accounts: 9, currencies: 1, first: '2026-02-27 10:00:00', last: '2026-11-27 18:30:00' },
      byStatus: [{ s: 'created', n: 29, amount: '3197100' }],
      byMonth: [{ m: '2026-02', n: 21, amount: '2097900' }],
      byAmount: [{ amount: 99900, currency: 'INR', n: 20 }, { amount: 249900, currency: 'INR', n: 9 }],
    }),
    payments: async () => ({
      rows: [{ id: 7, amount: 99900, currency: 'INR', status: 'created ', description: 'Premium Membership upgrade', created_at: '2026-02-27 10:00:00', orderTail: 'Wx9Z', hasPaymentId: 0, linkedAccount: 1 }],
      total: 29,
    }),
    saved: async () => ({ t: { total: 5, accounts: 2, auctions: 5 }, top: [{ id: 10, n: 2, aid: 10, title: 'Flat', property_type: 'Flat', city_name: 'Chennai', bank_name: 'SBI', is_active: 1 }, { id: 99, n: 1, aid: null }] }),
    mediaSummary: async () => ({ a: { total: 10, mainImage: 6, placeholderImage: 2, noticeColumn: 4, withGallery: 1, withNoticeFiles: 3, noPhoto: 5, noNotice: 5 }, img: { files: 1, auctions: 1 }, ntc: { files: 3, auctions: 3 }, types: [{ ext: 'pdf', n: 3 }] }),
    blogs: async () => ({ rows: [], total: 0, featured: 0 }),
    adminTableExists: async () => false,
    memberPlans: async () => ({
      members: 3, t: { buyers: 2, current: 1, expiringSoon: 1, expired: 1 },
      byExpiryMonth: [{ m: '2027-01', n: 1 }], byMode: [{ mode: 'test', buyers: 2, orders: 3 }], modes: ['live', 'test'],
    }),
    legacySaved: async () => ({ total: 5, accounts: 2 }),
  };
  const svc = createInsightsService({ repo, now: () => NOW });

  test('subscriptions: Auctions2.0 members and their own paid orders; AuctionBank kept separate', async () => {
    const s = await svc.subscriptions();
    assert.equal(s.source, 'Auctions2.0 auctionhub_users + paid auctionhub_payment_orders');
    assert.equal(s.accounts, 3, 'Auctions2.0 members, not AuctionBank users');
    assert.deepEqual(s.premium, { accounts: 2, current: 1, expired: 1, expiringSoon: 1, noExpiry: 0 });
    assert.deepEqual(s.byType.map((t) => [t.type, t.accounts]), [['PREMIUM', 1], ['FREE', 2]]);
    assert.deepEqual(s.modes, ['live', 'test']);
    assert.equal(s.planTablesExist, true);
    // AuctionBank's 16 accounts are reported separately and never added to the Auctions2.0 figures.
    assert.equal(s.auctionBank.available, true);
    assert.equal(s.auctionBank.accounts, 16);
    assert.match(s.auctionBank.source, /AuctionBank .*separate system/);
    assert.deepEqual(s.auctionBank.byType.map((t) => t.type), ['PREMIUM', 'FREE', 'NOT_SET']);
  });

  test('subscriptions: AuctionBank figures failing does not hide the Auctions2.0 ones', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
    const s = await createInsightsService({ repo: { ...repo, plans: async () => { throw denied; } }, now: () => NOW }).subscriptions();
    assert.equal(s.accounts, 3);
    assert.deepEqual(s.auctionBank, { available: false, reason: 'the database account is missing a read permission' });
  });

  test('payment summary: paise → rupees, nothing personal', async () => {
    const p = await svc.paymentSummary();
    assert.equal(p.amount, 31971);
    assert.equal(p.withPaymentId, 0);
    assert.deepEqual(p.pricePoints, [{ amount: 999, currency: 'INR', count: 20 }, { amount: 2499, currency: 'INR', count: 9 }]);
    assert.deepEqual(p.byStatus, [{ status: 'created', count: 29, amount: 31971 }]);
  });

  test('payment rows: masked order reference, no customer or account identity', async () => {
    const { items, meta } = await svc.payments({ page: 1, limit: 25 });
    assert.deepEqual(items[0], {
      id: 7, amount: 999, currency: 'INR', status: 'created', description: 'Premium Membership upgrade',
      createdAt: '2026-02-27T10:00:00+05:30', orderRef: '…Wx9Z', gatewayPaymentRecorded: false, linkedAccount: true,
    });
    assert.equal(meta.totalPages, 2);
  });

  test('saved: top auctions without any account identity; deleted auctions flagged', async () => {
    const s = await svc.saved();
    assert.deepEqual(Object.keys(s).sort(), ['accounts', 'auctionBank', 'auctions', 'source', 'top', 'total']);
    assert.equal(s.source, 'Auctions2.0 auctionhub_saved_auctions');
    assert.deepEqual(s.auctionBank, { available: true, total: 5, accounts: 2 }, 'AuctionBank totals only, separately');
    assert.equal(s.top[0].exists, true);
    assert.equal(s.top[1].exists, false);
    assert.equal(s.top[1].title, null);
  });

  test('a missing grant becomes 503 ADMIN_DATA_UNAVAILABLE, and platform figures fail one by one', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
    const s = createInsightsService({ repo: { ...repo, paymentSummary: async () => { throw denied; } }, now: () => NOW });
    await assert.rejects(s.paymentSummary(), (e) => e.status === 503 && e.code === 'ADMIN_DATA_UNAVAILABLE');
    const p = await s.platform();
    assert.equal(p.payments.available, false);
    assert.equal(p.plans.available, true);
    assert.equal(p.media.available, true);
    assert.equal(p.blogs.total, 0);
  });

  test('other errors are not hidden', async () => {
    const s = createInsightsService({ repo: { ...repo, blogs: async () => { throw new Error('boom'); } } });
    await assert.rejects(s.blogs({ page: 1, limit: 5 }), /boom/);
  });
});

test('bitOn decodes MySQL BIT(1) buffers as well as numbers', async () => {
  const { bitOn } = await import('../src/admin/admin.service.js');
  assert.equal(bitOn(Buffer.from([1])), true);
  assert.equal(bitOn(Buffer.from([0])), false);
  assert.equal(bitOn(1), true);
  assert.equal(bitOn('1'), true);
  assert.equal(bitOn(0), false);
  assert.equal(bitOn(null), false);
  assert.equal(bitOn(true), true);
});
