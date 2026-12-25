/**
 * SQL for Add and Edit. INSERT and UPDATE only, never DELETE or DDL (tests/admin.writes.sql.test.js checks every
 * statement). Column names come only from the whitelists below, which match docs/sql/auctionhub_writer.grants.sql;
 * every value is a bound parameter.
 *
 * `q` / `conn` is anything with mysql2's `query(sql, params) → [rows]`: the writer connection inside a transaction,
 * or (for the read-only "edit record" endpoints) the app's READ ONLY pool.
 */

/** API field → auctions column, for the columns Add sets and Edit may change. */
export const AUCTION_COLUMNS = Object.freeze({
  title: 'title', bankName: 'bank_name', city: 'city_name', propertyType: 'property_type', reservePrice: 'reserve_price',
  auctionDate: 'auction_date', listed: 'is_active', auctionEndDate: 'auction_end_date', emdLastDate: 'emd_last_date',
  inspectionDate: 'inspection_date', emdAmount: 'emd_amount', bidIncrement: 'bid_increment', description: 'description',
  locality: 'locality', location: 'location', area: 'area', facing: 'facing', ownership: 'ownership', possession: 'possession',
  bankContactDetails: 'bank_contact_details', contactOfficer: 'contact_officer', contactNumber: 'contact_number',
  borrowerName: 'borrower_name', imageUrl: 'image_url', noticeUrl: 'notice_url',
});
/** Set by the server on Add only; never changed by Edit (no UPDATE grant on them except updated_at). */
export const AUCTION_SERVER_COLUMNS = Object.freeze(['property_id', 'created_at', 'created_by_email', 'updated_at']);

export const BLOG_COLUMNS = Object.freeze({
  title: 'title', content: 'content', isFeatured: 'is_featured', author: 'author', category: 'category',
  excerpt: 'excerpt', imageUrl: 'image_url', readTime: 'read_time',
});

/** images → auction_images.image_url, notices → auction_notices.notice_url; `main` is the matching auctions column. */
export const MEDIA = Object.freeze({
  images: { table: 'auction_images', column: 'image_url', main: 'image_url' },
  notices: { table: 'auction_notices', column: 'notice_url', main: 'notice_url' },
});

const allowed = new Set([...Object.values(AUCTION_COLUMNS), ...AUCTION_SERVER_COLUMNS, ...Object.values(BLOG_COLUMNS), 'auction_id']);
const col = (c) => {
  if (!allowed.has(c)) throw new Error(`Column not allowed: ${c}`);
  return `\`${c}\``;
};
const rows = async (q, sql, params) => (await q.query(sql, params))[0];

const RECORD_COLUMNS = ['id', 'property_id', ...Object.values(AUCTION_COLUMNS), 'created_at', 'updated_at'];
const BLOG_RECORD_COLUMNS = ['id', ...Object.values(BLOG_COLUMNS), 'created_at'];

export const writeRepository = {
  // ---- reads used by Edit (SELECT only) ----
  async auction(q, id) {
    const [row] = await rows(q, `SELECT ${RECORD_COLUMNS.map((c) => `\`${c}\``).join(', ')} FROM auctions WHERE id = ? LIMIT 1`, [id]);
    if (!row) return null;
    const [images, notices] = await Promise.all([
      rows(q, 'SELECT image_url AS u FROM auction_images WHERE auction_id = ?', [id]),
      rows(q, 'SELECT notice_url AS u FROM auction_notices WHERE auction_id = ?', [id]),
    ]);
    return { row, images: images.map((r) => r.u), notices: notices.map((r) => r.u) };
  },
  async auctionExists(q, id) {
    return (await rows(q, 'SELECT id FROM auctions WHERE id = ? LIMIT 1', [id])).length > 0;
  },
  async mediaCount(q, kind, id, url) {
    const m = MEDIA[kind];
    const [r] = await rows(q, `SELECT COUNT(*) AS n FROM ${m.table} WHERE auction_id = ? AND ${col(m.column)} = ?`, [id, url]);
    return Number(r.n);
  },
  async blog(q, id) {
    const [row] = await rows(q, `SELECT ${BLOG_RECORD_COLUMNS.map((c) => `\`${c}\``).join(', ')} FROM blogs WHERE id = ? LIMIT 1`, [id]);
    return row ?? null;
  },

  // ---- writes (writer connection, inside a transaction) ----
  /** @param values { column: value } → insertId */
  /** An existing auction with the same bank, title and auction date: the same listing entered twice. */
  async duplicateAuction(q, { bankName, title, auctionDate }) {
    const [row] = await rows(q, 'SELECT id FROM auctions WHERE bank_name = ? AND title = ? AND auction_date = ? LIMIT 1', [bankName, title, auctionDate]);
    return row?.id ?? null;
  },
  async insertAuction(conn, values) {
    const cols = Object.keys(values);
    const [res] = await conn.query(`INSERT INTO auctions (${cols.map(col).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => values[c]));
    return res.insertId;
  },
  /** Optimistic: matches only if updated_at is still what the editor loaded. → rows matched (0 = conflict). */
  async updateAuction(conn, id, version, values) {
    const cols = Object.keys(values);
    const [res] = await conn.query(
      `UPDATE auctions SET ${cols.map((c) => `${col(c)} = ?`).join(', ')} WHERE id = ? AND ${version == null ? 'updated_at IS NULL' : 'updated_at = ?'}`,
      [...cols.map((c) => values[c]), id, ...(version == null ? [] : [version])],
    );
    return res.affectedRows;
  },
  /** Changes one image/notice row (rows have no key: matched by auction and current link). → rows changed. */
  async updateMediaRow(conn, kind, id, from, to) {
    const m = MEDIA[kind];
    const [res] = await conn.query(`UPDATE ${m.table} SET ${col(m.column)} = ? WHERE auction_id = ? AND ${col(m.column)} = ? LIMIT 1`, [to, id, from]);
    return res.affectedRows;
  },
  async insertMediaRow(conn, kind, id, url) {
    const m = MEDIA[kind];
    await conn.query(`INSERT INTO ${m.table} (${col('auction_id')}, ${col(m.column)}) VALUES (?, ?)`, [id, url]);
  },
  /** Keeps auctions.image_url / notice_url in step when the matching media row's link changes. → rows changed. */
  async updateMainMedia(conn, kind, id, from, to, now) {
    const m = MEDIA[kind];
    const [res] = await conn.query(`UPDATE auctions SET ${col(m.main)} = ?, ${col('updated_at')} = ? WHERE id = ? AND ${col(m.main)} = ?`, [to, now, id, from]);
    return res.affectedRows;
  },
  /** An existing post with the same title. */
  async duplicateBlog(q, title) {
    const [row] = await rows(q, 'SELECT id FROM blogs WHERE title = ? LIMIT 1', [title]);
    return row?.id ?? null;
  },
  async insertBlog(conn, values) {
    const cols = Object.keys(values);
    const [res] = await conn.query(`INSERT INTO blogs (${cols.map(col).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => values[c]));
    return res.insertId;
  },
  /** Optimistic without an updated_at column: every editable column must still hold what the editor loaded. */
  async updateBlog(conn, id, previous, values) {
    const cols = Object.keys(values);
    const prev = Object.keys(previous);
    const [res] = await conn.query(
      `UPDATE blogs SET ${cols.map((c) => `${col(c)} = ?`).join(', ')} WHERE id = ? AND ${prev.map((c) => `${col(c)} <=> ?`).join(' AND ')}`,
      [...cols.map((c) => values[c]), id, ...prev.map((c) => previous[c])],
    );
    return res.affectedRows;
  },
};

/** Runs fn(conn) in one transaction on the writer pool; rolls back on any error. */
/**
 * Runs fn in one transaction. With `lock`, the work is serialised across every AuctionHub process by a MySQL named
 * lock (GET_LOCK needs no privilege and touches no table), taken BEFORE the transaction starts and released after
 * the commit, so a second identical "Add" sees the first one's row and is refused as a duplicate.
 */
export async function inTransaction(pool, fn, { lock } = {}) {
  const conn = await pool.getConnection();
  let locked = false;
  try {
    if (lock) {
      const [[{ ok }]] = await conn.query('SELECT GET_LOCK(?, 10) AS ok', [lock]);
      if (Number(ok) !== 1) throw Object.assign(new Error('Named lock timeout'), { code: 'ADMIN_LOCK_TIMEOUT' });
      locked = true;
    }
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    if (locked) await conn.query('DO RELEASE_LOCK(?)', [lock]).catch(() => {});
    conn.release();
  }
}
