// Safety of admin Add/Edit without a database: the writer account rules (writerDb.js), and every SQL statement the
// write service can issue, captured and checked against the DBA grant file. No connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { findWriterGrantProblems, readWriterConfig, WRITABLE_TABLES } from '../src/admin/writerDb.js';
import { createWriteService, createAuctionCore, auctionRuleErrors, propertyIdFor, propertyIdDigits, PROPERTY_ID_ATTEMPTS, readTimeOf, nowIstMicro, toAuctionRecord, blogVersion } from '../src/admin/admin.write.service.js';
import { AUCTION_COLUMNS } from '../src/admin/admin.write.repository.js';
import { createLogAuditSink } from '../src/admin/admin.audit.js';

const DB = 'aquection_db';
/** What MySQL 8 prints for the proposed grants (column lists abbreviated). */
const GOOD = [
  "GRANT USAGE ON *.* TO `auctionhub_writer`@`localhost`",
  "GRANT SELECT, INSERT (`title`, `is_active`, `property_id`), UPDATE (`title`, `updated_at`) ON `aquection_db`.`auctions` TO `auctionhub_writer`@`localhost`",
  "GRANT SELECT, INSERT (`auction_id`, `image_url`), UPDATE (`image_url`) ON `aquection_db`.`auction_images` TO `auctionhub_writer`@`localhost`",
  "GRANT SELECT, INSERT (`auction_id`, `notice_url`), UPDATE (`notice_url`) ON `aquection_db`.`auction_notices` TO `auctionhub_writer`@`localhost`",
  "GRANT SELECT, INSERT (`title`, `content`), UPDATE (`title`) ON `aquection_db`.`blogs` TO `auctionhub_writer`@`localhost`",
];

describe('writer account: refused unless it is narrow', () => {
  test('the proposed grants pass', () => assert.deepEqual(findWriterGrantProblems(GOOD, DB), []));

  test('DELETE, DDL, server-wide, schema-wide, other tables, other databases, GRANT OPTION and roles are refused', () => {
    const cases = [
      ["GRANT SELECT, INSERT, UPDATE, DELETE ON `aquection_db`.`auctions` TO `w`@`localhost`", /DELETE on auctions/],
      ["GRANT ALL PRIVILEGES ON `aquection_db`.`blogs` TO `w`@`localhost`", /ALL PRIVILEGES/],
      ["GRANT SELECT, ALTER ON `aquection_db`.`auctions` TO `w`@`localhost`", /ALTER/],
      ["GRANT SELECT, DROP ON `aquection_db`.`auctions` TO `w`@`localhost`", /DROP/],
      ["GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP ON *.* TO `hado`@`localhost` WITH GRANT OPTION", /server-wide/],
      ["GRANT SELECT, INSERT ON `aquection_db`.* TO `w`@`localhost`", /schema-wide/],
      ["GRANT SELECT, UPDATE (`blocked`) ON `aquection_db`.`users` TO `w`@`localhost`", /users/],
      ["GRANT SELECT ON `aquection_db`.`payments` TO `w`@`localhost`", /payments/],
      ["GRANT SELECT ON `other_db`.`auctions` TO `w`@`localhost`", /another database/],
      ["GRANT SELECT ON `aquection_db`.`auctions` TO `w`@`localhost` WITH GRANT OPTION", /can grant/],
      ["GRANT `app_role`@`%` TO `w`@`localhost`", /role/],
      ["GRANT SELECT, LOCK TABLES ON `aquection_db`.`auctions` TO `w`@`localhost`", /LOCK TABLES/],
    ];
    for (const [line, re] of cases) assert.match(findWriterGrantProblems([...GOOD, line], DB).join('; '), re, line);
  });

  test('column names that contain privilege words are not mistaken for privileges', () => {
    assert.deepEqual(findWriterGrantProblems(["GRANT SELECT, UPDATE (`deleted_flag`, `created_at`) ON `aquection_db`.`blogs` TO `w`@`localhost`"], DB), []);
  });

  test('config: never hado/root/the read account; must be set', () => {
    const base = { DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_NAME: DB, DB_USER: 'hado' };
    assert.match(readWriterConfig(base).problems.join(), /not set/);
    assert.match(readWriterConfig({ ...base, DB_WRITE_USER: 'hado', DB_WRITE_PASSWORD: 'x' }).problems.join(), /may not be used/);
    assert.match(readWriterConfig({ ...base, DB_WRITE_USER: 'root', DB_WRITE_PASSWORD: 'x' }).problems.join(), /may not be used/);
    assert.match(readWriterConfig({ ...base, DB_USER: 'reader', DB_WRITE_USER: 'reader', DB_WRITE_PASSWORD: 'x' }).problems.join(), /different account/);
    const noKey = readWriterConfig({ ...base, DB_USER: 'reader', DB_WRITE_USER: 'auctionhub_writer', DB_WRITE_PASSWORD: 'x' });
    assert.match(noKey.problems.join(), /DB_WRITE_SSL_CA or DB_WRITE_SERVER_PUBLIC_KEY/); // never fetch the RSA key over plain TCP
    const ok = readWriterConfig({ ...base, DB_USER: 'reader', DB_WRITE_USER: 'auctionhub_writer', DB_WRITE_PASSWORD: 'x', DB_WRITE_SERVER_PUBLIC_KEY: '/keys/mysql.pem' });
    assert.deepEqual(ok.problems, []);
    assert.equal(ok.database, DB);
  });
});

// ---- capture every statement the service can issue ----
function fakePool(rowFor) {
  const statements = [];
  const conn = {
    beginTransaction: async () => statements.push('BEGIN'), commit: async () => statements.push('COMMIT'),
    rollback: async () => statements.push('ROLLBACK'), release: () => {},
    query: async (sql, params) => {
      statements.push(sql);
      if (/GET_LOCK/.test(sql)) return [[{ ok: 1 }]];
      if (/RELEASE_LOCK/.test(sql)) return [{}];
      if (/WHERE (bank_name|title) = \?/.test(sql)) return [[]]; // duplicate checks: none found
      if (/^SELECT COUNT/.test(sql)) return [[{ n: 0 }]];
      if (/^SELECT id FROM auctions/.test(sql)) return [[{ id: 1 }]];
      if (/^SELECT .* FROM auctions/s.test(sql)) return [[rowFor.auction]];
      if (/^SELECT .* FROM blogs/s.test(sql)) return [[rowFor.blog]];
      if (/^SELECT/.test(sql)) return [[]];
      return [{ insertId: 1, affectedRows: 1 }];
    },
  };
  return { pool: { getConnection: async () => conn }, statements };
}
const AUCTION_ROW = {
  id: 1, property_id: 'TEST00000000001', title: 'Old title', bank_name: 'Test Bank', city_name: 'Chennai', property_type: 'Flat',
  reserve_price: '2500000.00', auction_date: '2027-02-10 11:00:00.000000', is_active: Buffer.from([1]), image_url: '/uploads/a.jpg', notice_url: '/uploads/n.pdf',
  created_at: '2026-12-01 10:00:00.000000', updated_at: '2026-12-01 10:00:00.000000',
};
const BLOG_ROW = { id: 1, title: 'Old', content: 'x', is_featured: Buffer.from([0]), created_at: '2026-12-01 09:00:00.000000' };
const ADMIN = { id: 7, email: 'ops@example.invalid', role: 'ADMIN' };

// Named-lock statements (duplicate guard on Add): MySQL's GET_LOCK/RELEASE_LOCK touch no table and need no privilege.
const LOCK_STATEMENTS = ['SELECT GET_LOCK(?, 10) AS ok', 'DO RELEASE_LOCK(?)'];
let lastLocks = [];

async function allStatements() {
  const { pool, statements } = fakePool({ auction: AUCTION_ROW, blog: BLOG_ROW });
  const s = createWriteService({ getPool: () => pool, readQuery: pool, now: () => '2026-12-25 10:00:00.000000' });
  await s.createAuction(ADMIN, { title: 'New flat title', bankName: 'Canara Bank', city: 'Chennai', propertyType: 'Flat', reservePrice: '100.00', auctionDate: '2027-01-01 10:00:00', listed: false, imageUrl: '/uploads/b.jpg', description: 'd' });
  await s.updateAuction(ADMIN, '1', { version: AUCTION_ROW.updated_at, changes: { title: 'Newer title', imageUrl: '/uploads/c.jpg', noticeUrl: '/uploads/m.pdf', listed: false } });
  await s.addMedia(ADMIN, '1', 'images', '/uploads/d.jpg');
  await s.updateMedia(ADMIN, '1', 'notices', { from: '/uploads/n.pdf', to: '/uploads/o.pdf' });
  await s.createBlog(ADMIN, { title: 'A post title', content: 'Hello world', isFeatured: true });
  await s.updateBlog(ADMIN, '1', { version: blogVersion(BLOG_ROW), changes: { title: 'New post title', content: 'More words' } });
  const sqls = statements.filter((x) => !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(x));
  lastLocks = sqls.filter((x) => LOCK_STATEMENTS.includes(x));
  return sqls.filter((x) => !LOCK_STATEMENTS.includes(x));
}

/** { table: { INSERT: Set, UPDATE: Set } } from docs/sql/auctionhub_writer.grants.sql */
async function grantedColumns() {
  const sql = (await readFile(new URL('../docs/sql/auctionhub_writer.grants.sql', import.meta.url), 'utf8')).split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  const out = {};
  for (const stmt of sql.split(';')) {
    const m = /GRANT ([\s\S]+?) ON `aquection_db`\.`(\w+)`/.exec(stmt);
    if (!m) continue;
    const t = (out[m[2]] ??= { INSERT: new Set(), UPDATE: new Set() });
    for (const [, priv, cols] of m[1].matchAll(/(INSERT|UPDATE) \(([^)]*)\)/g)) cols.split(',').forEach((c) => t[priv].add(c.trim().replace(/`/g, '')));
  }
  return out;
}

describe('every statement the write service can issue', () => {
  test('the only non-table statements are the two named-lock calls, with the lock name bound, taken and released in pairs', async () => {
    await allStatements();
    assert.equal(lastLocks.filter((x) => x.startsWith('SELECT GET_LOCK')).length, 2, 'one lock per Add (auction, blog)');
    assert.equal(lastLocks.filter((x) => x.startsWith('DO RELEASE_LOCK')).length, 2, 'every lock released');
  });

  test('INSERT/UPDATE/SELECT only, on the 4 writable tables only: no DELETE, DDL, REPLACE or GRANT', async () => {
    const sqls = await allStatements();
    assert.ok(sqls.length > 15);
    for (const sql of sqls) {
      assert.match(sql, /^(SELECT|INSERT INTO|UPDATE) /, sql);
      assert.doesNotMatch(sql, /\b(DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|GRANT|RENAME|LOCK)\b/i, sql);
      const tables = [...sql.matchAll(/\b(?:FROM|INTO|UPDATE)\s+`?(\w+)`?/gi)].map((m) => m[1]);
      for (const t of tables) assert.ok(WRITABLE_TABLES.includes(t), `${t} in ${sql}`);
      assert.doesNotMatch(sql, /\b(users|payments|user_saved_auctions|flyway_schema_history|auctionhub_admins)\b/, sql);
    }
  });

  test('every column written is granted in docs/sql/auctionhub_writer.grants.sql (so the DBA file is enough, and no more is asked)', async () => {
    const granted = await grantedColumns();
    const used = { auctions: { INSERT: new Set(), UPDATE: new Set() } };
    for (const sql of await allStatements()) {
      let m = /^INSERT INTO (\w+) \(([^)]*)\)/.exec(sql);
      if (m) {
        for (const c of m[2].split(',')) {
          const col = c.trim().replace(/`/g, '');
          assert.ok(granted[m[1]]?.INSERT.has(col), `INSERT ${m[1]}.${col} not granted`);
          if (m[1] === 'auctions') used.auctions.INSERT.add(col);
        }
        continue;
      }
      m = /^UPDATE (\w+) SET (.+?) WHERE/.exec(sql);
      if (m) {
        for (const [, col] of m[2].matchAll(/`(\w+)` = \?/g)) assert.ok(granted[m[1]]?.UPDATE.has(col), `UPDATE ${m[1]}.${col} not granted`);
      }
    }
    // The server-only columns are written on Add, and never granted for UPDATE.
    for (const c of ['property_id', 'created_at', 'created_by_email']) {
      assert.ok(used.auctions.INSERT.has(c), c);
      assert.ok(!granted.auctions.UPDATE.has(c), `${c} must not be updatable`);
    }
    assert.ok(!granted.auctions.UPDATE.has('id'));
    // Every Edit field has an UPDATE grant.
    for (const c of Object.values(AUCTION_COLUMNS)) assert.ok(granted.auctions.UPDATE.has(c), `Edit field ${c} lacks an UPDATE grant`);
  });

  test('values are always bound parameters: no user text inside the SQL', async () => {
    for (const sql of await allStatements()) assert.doesNotMatch(sql, /New flat title|Newer title|uploads|Hello world|Canara/, sql);
  });
});

describe('rules and shaping', () => {
  const NOW = '2026-12-25 10:00:00.000000';
  test('cross-field rules apply on Add, and on Edit only when one of their fields changes', () => {
    const v = { reservePrice: '100.00', emdAmount: '200.00', auctionDate: '2027-01-10 11:00:00', auctionEndDate: '2027-01-09 11:00:00', emdLastDate: null, inspectionDate: null };
    assert.deepEqual(auctionRuleErrors(v, [], { creating: true, now: NOW }).map((d) => d.field).sort(), ['auctionEndDate', 'emdAmount']);
    assert.deepEqual(auctionRuleErrors(v, ['title'], { creating: false, now: NOW }), []); // existing bad data doesn't block unrelated edits
    assert.deepEqual(auctionRuleErrors(v, ['emdAmount'], { creating: false, now: NOW }).map((d) => d.field), ['emdAmount']);
    assert.deepEqual(auctionRuleErrors({ ...v, emdAmount: null, auctionEndDate: null, auctionDate: '2026-12-01 10:00:00' }, [], { creating: true, now: NOW }).map((d) => d.field), ['auctionDate']);
  });

  test('public IDs follow AuctionBank exactly: 4 bank letters, 1–3 letters padded with X, or PROP; then 11 digits', () => {
    const d = () => '12345678901';
    const cases = [
      ['Canara Bank', 'CANA'], ['State Bank of India', 'STAT'], ['Indian Bank', 'INDI'], ['HDFC Bank Limited', 'HDFC'], ['IDBI', 'IDBI'],
      ['SBI', 'SBIX'], ['UCO', 'UCOX'], ['sbi', 'SBIX'], ['S.B.I.', 'SBIX'], ['J&K Bank', 'JKBA'], ['J&K', 'JKXX'], ['YE', 'YEXX'], ['A', 'AXXX'],
      ['  Punjab National Bank ', 'PUNJ'], ['123 Finance', 'FINA'],
      [null, 'PROP'], [undefined, 'PROP'], ['', 'PROP'], ['   ', 'PROP'], ['123', 'PROP'], ['&-.', 'PROP'],
    ];
    for (const [bank, prefix] of cases) assert.equal(propertyIdFor(bank, d), `${prefix}12345678901`, String(bank));
    // AuctionBank keeps only A–Z/a–z before upper-casing, so non-English letters add nothing to the prefix.
    assert.equal(propertyIdFor('Straße', d), 'STRA12345678901');
    assert.equal(propertyIdFor('ßank', d), 'ANKX12345678901');
    for (const bank of ['Indian Bank', 'SBI', null]) assert.match(propertyIdFor(bank), /^[A-Z]{4}\d{11}$/);
  });

  test('the 11 digits stay in AuctionBank\'s range 10000000000–99999999999', () => {
    for (let i = 0; i < 2000; i += 1) {
      const n = Number(propertyIdDigits());
      assert.ok(Number.isInteger(n) && n >= 10_000_000_000 && n <= 99_999_999_999, String(n));
    }
  });

  test('createAuctionCore: duplicate guard, generated property_id, retry on a clash, gives up after the limit', async () => {
    const values = { title: 'New flat title', bank_name: 'SBI', auction_date: '2027-01-01 10:00:00', created_at: 't', updated_at: 't', created_by_email: ADMIN.email };
    const connWith = (failures, code = 'ER_DUP_ENTRY', duplicateId = null) => {
      const inserts = [];
      return { inserts, query: async (sql, params) => {
        if (/^SELECT id FROM auctions WHERE bank_name/.test(sql)) return [duplicateId ? [{ id: duplicateId }] : []];
        if (/^INSERT INTO auctions/.test(sql)) {
          inserts.push(params);
          if (inserts.length <= failures) throw Object.assign(new Error('Duplicate entry'), { code });
          return [{ insertId: 42 }];
        }
        throw new Error(`unexpected: ${sql}`);
      } };
    };
    const ids = [];
    const gen = (bank) => { const id = propertyIdFor(bank, () => String(10_000_000_000 + ids.length)); ids.push(id); return id; };

    const ok = connWith(0);
    assert.equal(await createAuctionCore(ok, { values, bankName: 'SBI', newPropertyId: gen }), 42);
    assert.equal(ok.inserts.length, 1);
    assert.ok(ok.inserts[0].includes('SBIX10000000000'), 'property_id generated from the bank, SBI → SBIX');

    ids.length = 0;
    const clash = connWith(PROPERTY_ID_ATTEMPTS - 1);
    assert.equal(await createAuctionCore(clash, { values, bankName: 'SBI', newPropertyId: gen }), 42);
    assert.equal(clash.inserts.length, PROPERTY_ID_ATTEMPTS, 'a clash is retried with a new property_id');
    assert.equal(new Set(ids).size, PROPERTY_ID_ATTEMPTS, 'every attempt uses a fresh ID');

    const always = connWith(Infinity);
    await assert.rejects(createAuctionCore(always, { values, bankName: 'SBI' }), (e) => e.code === 'ER_DUP_ENTRY');
    assert.equal(always.inserts.length, PROPERTY_ID_ATTEMPTS, 'gives up after the limit');

    const other = connWith(1, 'ER_NO_DEFAULT_FOR_FIELD');
    await assert.rejects(createAuctionCore(other, { values, bankName: 'SBI' }), (e) => e.code === 'ER_NO_DEFAULT_FOR_FIELD');
    assert.equal(other.inserts.length, 1, 'other errors are not retried');

    const dup = connWith(0, 'ER_DUP_ENTRY', 12503);
    await assert.rejects(createAuctionCore(dup, { values, bankName: 'SBI' }), (e) => e.code === 'ADMIN_DUPLICATE_AUCTION' && e.status === 409);
    assert.equal(dup.inserts.length, 0, 'an exact duplicate inserts nothing');
  });

  test('manual Add goes through createAuctionCore with the injected generator; property_id never comes from the body', async () => {
    const { pool, statements } = fakePool({ auction: AUCTION_ROW, blog: BLOG_ROW });
    const seen = [];
    const s = createWriteService({ getPool: () => pool, readQuery: pool, now: () => '2026-12-25 10:00:00.000000', newPropertyId: (bank) => { seen.push(bank); return propertyIdFor(bank, () => '12345678901'); } });
    await s.createAuction(ADMIN, { title: 'New flat title', bankName: 'UCO', city: 'Chennai', propertyType: 'Flat', reservePrice: '100.00', auctionDate: '2027-01-01 10:00:00', listed: false });
    assert.deepEqual(seen, ['UCO']);
    const insert = statements.find((x) => /^INSERT INTO auctions/.test(x));
    assert.match(insert, /`property_id`/);
    assert.ok(statements.some((x) => x === 'SELECT GET_LOCK(?, 10) AS ok'), 'runs under the create lock');
  });

  test('time, read time and the editor record', () => {
    assert.equal(nowIstMicro(new Date('2026-12-25T04:30:00.123Z')), '2026-12-25 10:00:00.123000');
    assert.equal(readTimeOf('word '.repeat(450)), '2 min read');
    assert.equal(readTimeOf(''), '1 min read');
    const r = toAuctionRecord({ row: AUCTION_ROW, images: ['/uploads/a.jpg'], notices: [] });
    assert.equal(r.version, '2026-12-01 10:00:00.000000');
    assert.equal(r.values.listed, true);
    assert.equal(r.values.auctionDate, '2027-02-10T11:00');
    assert.equal(r.values.reservePrice, '2500000.00');
    assert.equal(r.values.emdAmount, null);
    assert.ok(!('created_by_email' in r) && !('createdByEmail' in r), 'the creator email is never sent to the browser');
  });

  test('audit lines carry field names, never values', () => {
    const lines = [];
    createLogAuditSink((l) => lines.push(l))({ at: NOW, adminId: 7, role: 'ADMIN', action: 'auction.update', table: 'auctions', key: '1', fields: ['title'], values: { title: 'secret' } });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[admin-audit\] \{.*"fields":\["title"\]/);
    assert.doesNotMatch(lines[0], /secret/);
    assert.throws(() => createLogAuditSink(() => {})({ action: 'auction.delete' }), /Unknown audit action/);
  });
});
