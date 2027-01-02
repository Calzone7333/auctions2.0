// Admin SQL builders and service logic. Pure: fake repositories, no database connection.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAdminAuctionQuery, buildGroupReport, buildUserListQuery, statusCase, ADMIN_USER_COLUMNS, MEMBER_PREMIUM_JOIN, adminUserColumns } from '../src/admin/admin.queries.js';
import { createAdminUserRepository } from '../src/admin/admin.repository.js';
import { createAdminService, mergeGroups, fillMonths, toAdminUser } from '../src/admin/admin.service.js';
import { auctionListSchema, userListSchema } from '../src/admin/admin.schemas.js';
import { deriveStatus, CATEGORY_SLUGS, categoryName } from '../src/utils/auctionMapper.js';

const NOW = '2026-12-25 12:00:00';
const placeholders = (sql) => (sql.match(/\?/g) ?? []).length;
const parse = (schema, q) => schema.parse(q);

describe('SQL builders', () => {
  test('auction list: every value is a parameter; placeholder count matches params', () => {
    const f = parse(auctionListSchema, { q: "50%_off'; DROP", status: 'upcoming', listed: 'active', bank: 'SBI', city: 'Chennai', category: 'land', from: '2026-01-01', to: '2026-12-31', sort: 'reservePrice', order: 'asc' });
    const q = buildAdminAuctionQuery(f, { now: NOW, cityVariants: ['Chennai', 'Chennai '] });
    assert.equal(placeholders(q.where), q.params.length);
    assert.ok(!q.where.includes('DROP') && !q.where.includes('SBI'));
    assert.ok(q.params.includes('%50\\%\\_off\'; DROP%'), 'LIKE wildcards escaped');
    assert.match(q.where, /is_active = 1/);
    assert.match(q.orderBy, /^reserve_price IS NULL, reserve_price ASC/);
  });

  test('auction list: includes unlisted rows unless filtered; default sort is newest update', () => {
    const q = buildAdminAuctionQuery(parse(auctionListSchema, {}), { now: NOW });
    assert.equal(q.where, '1 = 1');
    assert.match(q.orderBy, /^updated_at DESC/);
    assert.match(buildAdminAuctionQuery(parse(auctionListSchema, { listed: 'inactive' }), { now: NOW }).where, /is_active = 0/);
  });

  test('unknown city spelling falls back to an exact match (no error, no injection)', () => {
    const q = buildAdminAuctionQuery(parse(auctionListSchema, { city: 'Atlantis' }), { now: NOW, cityVariants: [] });
    assert.ok(q.where.includes('TRIM(city_name) = ?'));
    assert.ok(q.params.includes('Atlantis'));
  });

  test('group report: placeholders match params for every grouping, with and without a range', () => {
    for (const g of ['status', 'bank', 'city', 'category', 'month']) {
      for (const range of [{}, { from: '2026-01-01', to: '2026-06-30' }]) {
        const q = buildGroupReport(g, range, NOW);
        assert.equal(placeholders(q.sql), q.params.length, `${g} ${JSON.stringify(range)}`);
        assert.match(q.sql, /^SELECT/);
      }
    }
  });

  test('statusCase uses the same rule as deriveStatus', () => {
    const { sql, params } = statusCase(NOW);
    assert.equal(params.length, 3);
    assert.match(sql, /'tbc'.*'upcoming'.*'live'.*'closed'/s);
    // Spot-check the JS rule the SQL mirrors.
    assert.equal(deriveStatus(null, null, NOW), 'tbc');
    assert.equal(deriveStatus('2026-12-30 10:00:00', null, NOW), 'upcoming');
    assert.equal(deriveStatus('2026-12-25 09:00:00', null, NOW), 'live');
    assert.equal(deriveStatus('2026-12-20 09:00:00', null, NOW), 'closed');
  });

  test('user queries: safe columns only; filters parameterised', () => {
    for (const bad of ['password_hash', 'reset_password_token', 'email_verification_token', 'failed_attempt', 'copy_count']) {
      assert.ok(!ADMIN_USER_COLUMNS.includes(bad), bad);
    }
    const q = buildUserListQuery(parse(userListSchema, { q: 'asha', role: 'ADMIN', accountType: 'PREMIUM', status: 'blocked', sort: 'email' }));
    assert.equal(placeholders(q.where), q.params.length);
    assert.deepEqual(q.params, ['%asha%', '%asha%', 'ADMIN']);
    assert.match(q.where, /IFNULL\(p\.running, 0\) > 0/, 'Premium = a running paid Auctions2.0 order, not a stored column');
    assert.match(q.orderBy, /^u\.email ASC/);
    const locked = buildUserListQuery(parse(userListSchema, { status: 'locked', accountType: 'FREE' }), 'Asia/Kolkata');
    assert.equal(placeholders(locked.where), locked.params.length);
    assert.deepEqual(locked.params, ['Asia/Kolkata'], 'lock_time compared in the sign-in clock');
    assert.match(locked.where, /u\.lock_time/);
  });

  test('member queries read Auctions2.0 tables only, never AuctionBank users by id', () => {
    assert.match(MEMBER_PREMIUM_JOIN, /FROM auctionhub_payment_orders/);
    assert.match(MEMBER_PREMIUM_JOIN, /status = 'paid' AND refunded_at IS NULL AND mode IN \(\?\)/);
    for (const col of ['account_type', 'plan_expiry_date', 'locked_until']) assert.ok(!new RegExp(`\\b${col}\\b`).test(ADMIN_USER_COLUMNS), col);
    assert.match(ADMIN_USER_COLUMNS, /^u\.id, u\.full_name/);
    const [cols, params] = adminUserColumns('Asia/Kolkata');
    assert.equal(placeholders(cols), params.length);
  });

  test('member repository: every statement names auctionhub_* tables only', async () => {
    const calls = [];
    const pool = { query: async (sql, params) => { calls.push({ sql, params }); return [/COUNT\(/.test(sql) ? [{ total: 0, n: 0 }] : [{ id: 1 }]]; } };
    const repo = createAdminUserRepository(() => pool, { premiumModes: () => ['live', 'test'] });
    await repo.list({ page: 1, limit: 10, sort: 'createdAt', status: 'active' });
    await repo.findById(1);
    await repo.stats();
    for (const { sql, params } of calls) {
      assert.doesNotMatch(sql, /\b(users|user_saved_auctions|payments)\b/, sql);
      assert.match(sql, /^SELECT\b/);
      assert.equal(placeholders(sql), params?.length ?? 0, sql);
    }
    assert.ok(calls.some((c) => /auctionhub_saved_auctions/.test(c.sql)));
    assert.ok(calls.some((c) => /auctionhub_refresh_tokens/.test(c.sql)));
  });

  test('schemas reject what the SQL builders must never see', () => {
    assert.throws(() => parse(auctionListSchema, { sort: 'id; DROP' }));
    assert.throws(() => parse(userListSchema, { role: 'SUPERADMIN' }));
    assert.throws(() => parse(userListSchema, { isAdmin: 'true' }));
  });
});

describe('service', () => {
  test('mergeGroups merges spelling variants, sorts by total and separates unassigned rows', () => {
    const { items, unassigned } = mergeGroups([
      { g: 'chennai', total: 3, upcoming: 1, live: 0, completed: 2, tbc: 0, inactive: 0, reserve: '100', nextAuction: '2027-01-05 11:00:00' },
      { g: 'Chennai ', total: 2, upcoming: 1, live: 0, completed: 1, tbc: 0, inactive: 0, reserve: '50', nextAuction: '2026-12-30 00:00:00' },
      { g: 'Kancheepuram', total: 9, upcoming: 0, live: 0, completed: 9, tbc: 0, inactive: 1, reserve: null, nextAuction: null },
      { g: null, total: 4, upcoming: 0, live: 0, completed: 4, tbc: 0, inactive: 0, reserve: '1', nextAuction: null },
    ], 'city');
    assert.deepEqual(items.map((i) => [i.label, i.total]), [['Kanchipuram', 9], ['Chennai', 5]]);
    assert.equal(items[1].reserveTotal, 150);
    assert.equal(items[1].nextAuction, '2026-12-30T00:00:00+05:30');
    assert.equal(unassigned.total, 4);
  });

  test('status groups come out in a fixed order with readable labels', () => {
    const { items } = mergeGroups(['tbc', 'closed', 'upcoming'].map((g) => ({ g, total: 1 })), 'status');
    assert.deepEqual(items.map((i) => i.label), ['Upcoming', 'Completed', 'Date to be confirmed']);
  });

  test('fillMonths returns every month in range, zeros for gaps', () => {
    const out = fillMonths({ from: '2026-10-01', to: '2027-01-31' }, [{ key: '2026-11', total: 4, upcoming: 1, completed: 3 }]);
    assert.deepEqual(out.map((m) => [m.month, m.total]), [['2026-10', 0], ['2026-11', 4], ['2026-12', 0], ['2027-01', 0]]);
  });

  test('toAdminUser whitelists fields and derives status', () => {
    const u = toAdminUser({ id: '5', email: 'a@example.test', role: 'USER', blocked: 0, locked: 1, emailVerified: 0, passwordHash: 'h', phone: '1' });
    assert.equal(u.status, 'locked');
    assert.deepEqual(Object.keys(u).sort(), ['accountType', 'createdAt', 'email', 'emailVerified', 'fullName', 'id', 'planExpiry', 'role', 'status']);
  });

  const svc = (cfg = { userDirectoryApproved: false }) => {
    const seen = {};
    const auctions = {
      overview: async () => ({ total: 10, inactive: 1, upcoming: 2, live: 1, completed: 6, tbc: 1, unassignedBank: 3 }),
      groupReport: async (g, range) => {
        seen[g] = range;
        if (g === 'bank') return [{ g: 'SBI', total: 5 }, { g: 'Canara Bank', total: 2 }, { g: null, total: 3 }];
        if (g === 'category') return [{ g: 'land', total: 6, upcoming: 1 }, { g: 'houses', total: 4 }];
        if (g === 'status') return [{ g: 'upcoming', total: 2 }, { g: 'closed', total: 6 }];
        return [];
      },
      categoryTypes: async () => [{ slug: 'land', t: 'Plot', n: 4 }, { slug: 'land', t: 'Vacant Land', n: 2 }],
      recentActivity: async () => [{ id: 7, property_id: 'P7', title: 'Plot', property_type: 'Plot', city_name: 'Chennai', bank_name: 'SBI', reserve_price: '100', auction_date: '2027-01-02 11:00:00', is_active: 1, created_at: '2026-12-01 10:00:00', updated_at: '2026-12-09 10:00:00' }],
      list: async () => ({ rows: [], total: 0 }),
      findById: async (id) => (id === '7' ? { row: { id: 7, property_id: 'P7', title: 'Plot', is_active: 0, bank_contact_details: 'Branch office', auction_date: null }, images: [], notices: [] } : null),
    };
    return { seen, service: createAdminService({ cfg, auctions, users: {}, cache: (_k, _t, fn) => fn(), now: () => NOW }) };
  };

  test('dashboard: real repository figures, default 14-month trend; a user-count failure never breaks it', async () => {
    const { service, seen } = svc();
    const d = await service.dashboard({});
    assert.equal(d.totals.auctions, 10);
    assert.equal(d.totals.banks, 2);
    assert.equal(d.totals.withoutBank, 3);
    assert.equal(d.totals.categories, 2);
    assert.equal(d.totals.categoriesTotal, CATEGORY_SLUGS.length); // "2 of N": N follows the category list
    assert.deepEqual(d.statusDistribution.map((s) => s.label), ['Upcoming', 'Completed']);
    assert.deepEqual(seen.month, { from: '2026-01-01', to: '2027-02-28' });
    assert.equal(d.trend.months.length, 14);
    assert.equal(d.recentActivity[0].listed, true);
    assert.equal(d.users.available, false); // the fake has no users.stats → counts unavailable, auction figures still served
  });

  test('user counts do not need the directory approval, and never touch the directory', async () => {
    const calls = [];
    const service = createAdminService({
      cfg: { userDirectoryApproved: false }, cache: (_k, _t, fn) => fn(), now: () => NOW,
      auctions: { overview: async () => ({}), groupReport: async () => [], recentActivity: async () => [] },
      users: {
        stats: async () => { calls.push('stats'); return { total: 16, admins: 7, premium: 2, blocked: 0, newLast30Days: 1, months: [{ month: '2026-12', n: 1 }] }; },
        list: async () => { calls.push('list'); return { rows: [], total: 0 }; },
      },
    });
    const d = await service.dashboard({});
    assert.deepEqual(d.users, { available: true, total: 16, admins: 7, premium: 2, blocked: 0, newLast30Days: 1, registrations: [{ month: '2026-12', count: 1 }] });
    assert.deepEqual(calls, ['stats']);
    await assert.rejects(service.listUsers({ page: 1, limit: 25 }), (e) => e.code === 'ADMIN_USERS_UNAVAILABLE');
    assert.deepEqual(calls, ['stats'], 'directory list never called');
  });

  test('dashboard: a date range is passed to the charts', async () => {
    const { service, seen } = svc();
    await service.dashboard({ from: '2026-03-01', to: '2026-04-30' });
    assert.deepEqual(seen.status, { from: '2026-03-01', to: '2026-04-30' });
    assert.deepEqual(seen.month, { from: '2026-03-01', to: '2026-04-30' });
  });

  test('banks: search, sort, paginate; unassigned rows counted separately', async () => {
    const { service } = svc();
    const r = await service.banks({ q: 'canara', sort: 'total', page: 1, limit: 25 });
    assert.deepEqual(r.items.map((b) => b.label), ['Canara Bank']);
    assert.equal(r.meta.withoutBank, 3);
    const byName = await service.banks({ sort: 'name', page: 1, limit: 1 });
    assert.equal(byName.items[0].label, 'Canara Bank');
    assert.equal(byName.meta.totalPages, 2);
  });

  test('categories: every category group present, with raw property types', async () => {
    const { service } = svc();
    const cats = await service.categories();
    // Follows the public site's category list (utils/auctionMapper.js), however many groups it defines.
    assert.deepEqual(cats.map((c) => c.slug).sort(), [...CATEGORY_SLUGS].sort());
    const land = cats.find((c) => c.slug === 'land');
    assert.deepEqual(land.topPropertyTypes, [{ type: 'Plot', count: 4 }, { type: 'Vacant Land', count: 2 }]);
  });

  test('auction details: unlisted rows visible to staff; unknown id → 404', async () => {
    const { service } = svc();
    const a = await service.getAuction('7');
    assert.equal(a.listed, false);
    assert.equal(a.bankContactDetails, 'Branch office');
    // category is { slug, name } from the shared category list, so the panel shows the current labels.
    assert.equal(a.category.name, categoryName(a.category.slug));
    await assert.rejects(service.getAuction('8'), (e) => e.status === 404);
  });

  test('users: missing DB grant → 503 ADMIN_USERS_UNAVAILABLE, not a 500', async () => {
    const service = createAdminService({
      cfg: { userDirectoryApproved: true }, auctions: {},
      users: { list: async () => { throw Object.assign(new Error('denied'), { code: 'ER_COLUMNACCESS_DENIED_ERROR' }); } },
    });
    await assert.rejects(service.listUsers({ page: 1, limit: 25 }), (e) => e.status === 503 && e.code === 'ADMIN_USERS_UNAVAILABLE');
  });
});
