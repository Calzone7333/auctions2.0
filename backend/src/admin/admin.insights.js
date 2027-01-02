/**
 * Read-only admin figures beyond the auction catalogue: Auctions2.0 plan status (from its own paid orders), payments,
 * auction media, saved auctions and blogs. AuctionBank's figures (`users`, `user_saved_auctions`, `payments`) are a
 * SEPARATE system: they are shown only as separately labelled, read-only totals and never matched to a member by id
 * (owner decision 31 Dec 2026; the two systems' ids overlap). Schema verified read-only against aquection_db on 25 Dec 2026
 * (docs/admin-management-plan.md §1.1). SELECT only.
 *
 * Privacy (owner decision 25 Dec 2026: aggregate counts are fine, personal details are not):
 *   - `auctionhub_users` and AuctionBank `users` are read through COUNT/SUM/GROUP BY only. No name, email, phone,
 *     password hash, token or id leaves here.
 *   - `payments` rows are returned WITHOUT customer_name / customer_email / customer_phone / user_id, and with the
 *     gateway order id cut to its last 4 characters. tests/admin.insights.test.js checks every statement for this.
 *
 * @param query (sql, params) => rows, the read-only helper from config/db.js (READ ONLY sessions, privilege guard first)
 */
import { ApiError } from '../utils/ApiError.js';
import { CARD_COLUMNS, istToIso, nowIST, addDaysIST, toCard, cleanText } from '../utils/auctionMapper.js';
import { escapeLike } from '../services/auctionQuery.js';
import { bitOn } from './admin.service.js';

const num = (v) => Number(v ?? 0);
const flag = bitOn;
/** Codes MySQL returns when the connected account lacks a grant: the figure is then unavailable, not broken. */
export const GRANT_ERRORS = new Set(['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR']);

/** Columns of `payments` the panel may read. Never customer_name, customer_email, customer_phone or user_id. */
export const PAYMENT_COLUMNS = `id, amount, currency, status, description, created_at,
  RIGHT(order_id, 4) AS orderTail,
  (payment_id IS NOT NULL AND TRIM(payment_id) <> '') AS hasPaymentId,
  (user_id IS NOT NULL) AS linkedAccount`;

const PAYMENT_SORT = {
  createdAt: (o) => `created_at IS NULL, created_at ${o}, id ${o}`,
  amount: (o) => `amount IS NULL, amount ${o}, id ${o}`,
};

const nonEmpty = (col) => `(${col} IS NOT NULL AND TRIM(${col}) <> '')`;

/**
 * `query` = the main read pool. `accountQuery` = the admin account-data pool (adminReadDb.js) for users, payments and
 * saved auctions; it defaults to `query`, so nothing changes until ADMIN_READ_DB_USER is configured.
 */
export function createInsightsRepository(query, { accountQuery = query, premiumModes = () => ['live'] } = {}) {
  const modes = () => { const m = premiumModes(); return m.length ? m : ['live']; };
  /** Per member: is a paid, unrefunded Auctions2.0 period running now, and when does the latest one end (UTC). */
  const perMember = `SELECT user_id, SUM(access_starts_at <= UTC_TIMESTAMP(6) AND access_ends_at > UTC_TIMESTAMP(6)) AS running,
                            MAX(access_ends_at) AS endsAt
                       FROM auctionhub_payment_orders WHERE status = 'paid' AND refunded_at IS NULL AND mode IN (?) GROUP BY user_id`;
  return {
    /** Auctions2.0 Premium from its own paid orders (counts only). The modes counted are those the site counts now. */
    async memberPlans() {
      const [[members], [t], byExpiryMonth, byMode] = await Promise.all([
        accountQuery('SELECT COUNT(id) AS n FROM auctionhub_users'),
        accountQuery(`SELECT COUNT(*) AS buyers, SUM(running > 0) AS current,
                             SUM(running > 0 AND endsAt <= UTC_TIMESTAMP(6) + INTERVAL 30 DAY) AS expiringSoon,
                             SUM(running = 0 AND endsAt <= UTC_TIMESTAMP(6)) AS expired
                        FROM (${perMember}) x`, [modes()]),
        accountQuery(`SELECT DATE_FORMAT(endsAt, '%Y-%m') AS m, COUNT(*) AS n FROM (${perMember}) x GROUP BY m ORDER BY m`, [modes()]),
        accountQuery(`SELECT mode, COUNT(DISTINCT user_id) AS buyers, COUNT(*) AS orders FROM auctionhub_payment_orders
                       WHERE status = 'paid' AND refunded_at IS NULL GROUP BY mode`),
      ]);
      return { members: num(members.n), t, byExpiryMonth, byMode, modes: modes() };
    },

    /** AuctionBank (separate system, read-only): plan status counts from users.account_type / plan_expiry_date. */
    async plans(now, soon) {
      const [byType, byExpiryMonth] = await Promise.all([
        accountQuery(`SELECT COALESCE(account_type, 'NOT_SET') AS t, COUNT(id) AS n,
                      SUM(plan_expiry_date IS NULL) AS noExpiry,
                      SUM(plan_expiry_date > ?) AS current,
                      SUM(plan_expiry_date <= ?) AS expired,
                      SUM(plan_expiry_date > ? AND plan_expiry_date <= ?) AS expiringSoon
                 FROM users GROUP BY t`, [now, now, now, soon]),
        accountQuery(`SELECT DATE_FORMAT(plan_expiry_date, '%Y-%m') AS m, COUNT(id) AS n FROM users
                WHERE plan_expiry_date IS NOT NULL GROUP BY m ORDER BY m`),
      ]);
      return { byType, byExpiryMonth };
    },

    async paymentSummary() {
      const [[totals], byStatus, byMonth, byAmount] = await Promise.all([
        accountQuery(`SELECT COUNT(id) AS total, SUM(amount) AS amount,
                      SUM(payment_id IS NOT NULL AND TRIM(payment_id) <> '') AS withPaymentId,
                      COUNT(DISTINCT user_id) AS accounts, COUNT(DISTINCT currency) AS currencies,
                      MIN(created_at) AS first, MAX(created_at) AS last
                 FROM payments`),
        accountQuery("SELECT COALESCE(NULLIF(LOWER(TRIM(status)), ''), 'unknown') AS s, COUNT(id) AS n, SUM(amount) AS amount FROM payments GROUP BY s ORDER BY n DESC"),
        accountQuery("SELECT DATE_FORMAT(created_at, '%Y-%m') AS m, COUNT(id) AS n, SUM(amount) AS amount FROM payments WHERE created_at IS NOT NULL GROUP BY m ORDER BY m"),
        accountQuery('SELECT amount, currency, COUNT(id) AS n FROM payments GROUP BY amount, currency ORDER BY amount'),
      ]);
      return { totals, byStatus, byMonth, byAmount };
    },

    async payments(f) {
      const where = ['1 = 1'];
      const params = [];
      if (f.status) { where.push("COALESCE(NULLIF(LOWER(TRIM(status)), ''), 'unknown') = ?"); params.push(f.status.toLowerCase()); }
      if (f.from) { where.push('created_at >= ?'); params.push(`${f.from} 00:00:00`); }
      if (f.to) { where.push('created_at <= ?'); params.push(`${f.to} 23:59:59.999999`); }
      const o = (f.order ?? 'desc') === 'asc' ? 'ASC' : 'DESC';
      const w = where.join(' AND ');
      const [rows, [{ total }]] = await Promise.all([
        accountQuery(`SELECT ${PAYMENT_COLUMNS} FROM payments WHERE ${w} ORDER BY ${PAYMENT_SORT[f.sort](o)} LIMIT ? OFFSET ?`, [...params, f.limit, (f.page - 1) * f.limit]),
        accountQuery(`SELECT COUNT(id) AS total FROM payments WHERE ${w}`, params),
      ]);
      return { rows, total: Number(total) };
    },

    async mediaSummary(placeholders) {
      const ph = placeholders.length ? { sql: 'TRIM(image_url) IN (?)', params: [placeholders] } : { sql: 'FALSE', params: [] };
      const [[a], [img], [ntc], types] = await Promise.all([
        query(`SELECT COUNT(*) AS total,
                      SUM(${nonEmpty('image_url')}) AS mainImage,
                      SUM(${nonEmpty('image_url')} AND ${ph.sql}) AS placeholderImage,
                      SUM(${nonEmpty('notice_url')}) AS noticeColumn,
                      SUM(EXISTS (SELECT 1 FROM auction_images i WHERE i.auction_id = a.id)) AS withGallery,
                      SUM(EXISTS (SELECT 1 FROM auction_notices n WHERE n.auction_id = a.id)) AS withNoticeFiles,
                      SUM(NOT (${nonEmpty('image_url')} AND NOT ${ph.sql})
                          AND NOT EXISTS (SELECT 1 FROM auction_images i WHERE i.auction_id = a.id)) AS noPhoto,
                      SUM(NOT ${nonEmpty('notice_url')}
                          AND NOT EXISTS (SELECT 1 FROM auction_notices n WHERE n.auction_id = a.id)) AS noNotice
                 FROM auctions a`, [...ph.params, ...ph.params]),
        query('SELECT COUNT(*) AS files, COUNT(DISTINCT auction_id) AS auctions FROM auction_images'),
        query('SELECT COUNT(*) AS files, COUNT(DISTINCT auction_id) AS auctions FROM auction_notices'),
        query(`SELECT LOWER(SUBSTRING_INDEX(SUBSTRING_INDEX(TRIM(notice_url), '?', 1), '.', -1)) AS ext, COUNT(*) AS n
                 FROM auction_notices WHERE ${nonEmpty('notice_url')} GROUP BY ext ORDER BY n DESC`),
      ]);
      return { a, img, ntc, types };
    },

    async mediaList(f, placeholders) {
      const ph = placeholders.length ? { sql: 'TRIM(a.image_url) IN (?)', params: [placeholders] } : { sql: 'FALSE', params: [] };
      const photo = `(${nonEmpty('a.image_url')} AND NOT ${ph.sql})`;
      const notice = nonEmpty('a.notice_url');
      const where = ['1 = 1'];
      const params = [];
      const add = (sql, ...p) => { where.push(sql); params.push(...p); };
      if (f.listed === 'active') add('a.is_active = 1');
      if (f.listed === 'inactive') add('a.is_active = 0');
      if (f.q) add("CONCAT_WS(' ', a.id, a.property_id, a.title, a.city_name, a.property_type, a.bank_name) LIKE ?", `%${escapeLike(f.q)}%`);
      if (f.has === 'gallery') add('COALESCE(i.n, 0) > 0');
      if (f.has === 'notices') add('COALESCE(n.n, 0) > 0');
      if (f.has === 'noPhoto') add(`NOT ${photo} AND COALESCE(i.n, 0) = 0`, ...ph.params);
      if (f.has === 'noNotice') add(`NOT ${notice} AND COALESCE(n.n, 0) = 0`);
      if (f.has === 'none') add(`NOT ${photo} AND COALESCE(i.n, 0) = 0 AND NOT ${notice} AND COALESCE(n.n, 0) = 0`, ...ph.params);
      const from = `auctions a
        LEFT JOIN (SELECT auction_id, COUNT(*) AS n FROM auction_images GROUP BY auction_id) i ON i.auction_id = a.id
        LEFT JOIN (SELECT auction_id, COUNT(*) AS n FROM auction_notices GROUP BY auction_id) n ON n.auction_id = a.id`;
      const w = where.join(' AND ');
      const cols = CARD_COLUMNS.map((c) => `a.\`${c}\``).join(', ');
      const [rows, [{ total }]] = await Promise.all([
        query(`SELECT ${cols}, a.is_active, ${notice} AS noticeColumn, COALESCE(i.n, 0) AS gallery, COALESCE(n.n, 0) AS noticeFiles
                 FROM ${from} WHERE ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`, [...params, f.limit, (f.page - 1) * f.limit]),
        query(`SELECT COUNT(*) AS total FROM ${from} WHERE ${w}`, params),
      ]);
      return { rows, total: Number(total) };
    },

    /** Auctions2.0 members' saved auctions (auctionhub_saved_auctions). */
    async saved() {
      const [[t], top] = await Promise.all([
        accountQuery('SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS accounts, COUNT(DISTINCT auction_id) AS auctions FROM auctionhub_saved_auctions'),
        accountQuery(`SELECT s.auction_id AS id, s.n, a.id AS aid, a.title, a.property_type, a.city_name, a.bank_name, a.is_active
                 FROM (SELECT auction_id, COUNT(*) AS n FROM auctionhub_saved_auctions GROUP BY auction_id) s
                 LEFT JOIN auctions a ON a.id = s.auction_id
                ORDER BY s.n DESC, s.auction_id DESC LIMIT 10`),
      ]);
      return { t, top };
    },

    /** AuctionBank (separate system, read-only): its saved-auction totals only. */
    async legacySaved() {
      const [t] = await accountQuery('SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS accounts FROM user_saved_auctions');
      return t;
    },

    async blogs(f) {
      const [rows, [{ total, featured }]] = await Promise.all([
        query(`SELECT id, title, author, category, created_at, CAST(is_featured AS UNSIGNED) AS featured, read_time, excerpt
                 FROM blogs ORDER BY created_at IS NULL, created_at DESC, id DESC LIMIT ? OFFSET ?`, [f.limit, (f.page - 1) * f.limit]),
        query('SELECT COUNT(*) AS total, SUM(is_featured = 1) AS featured FROM blogs'),
      ]);
      return { rows, total: Number(total), featured: num(featured) };
    },

    /** Whether migration 002 has been run (information_schema only). */
    async adminTableExists() {
      const [{ n }] = await query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auctionhub_admins'");
      return num(n) > 0;
    },
  };
}

/** Amounts are stored in paise (Razorpay's smallest unit: 99900 = ₹999.00). */
const rupees = (paise) => (paise == null ? null : Number(paise) / 100);

/**
 * @param deps.repo            createInsightsRepository(query)
 * @param deps.getPlaceholders () => Promise<Set<string>> generic placeholder image paths
 * @param deps.now             () => IST "YYYY-MM-DD HH:MM:SS"
 */
export function createInsightsService({ repo, getPlaceholders = async () => new Set(), now = nowIST }) {
  /** Turns a missing grant/table into 503 with a plain explanation; other errors pass through. */
  const guarded = (what) => async (fn) => {
    try {
      return await fn();
    } catch (e) {
      if (GRANT_ERRORS.has(e.code)) {
        throw ApiError.unavailable(`${what} can't be read: the database account is missing a read permission.`, 'ADMIN_DATA_UNAVAILABLE');
      }
      throw e;
    }
  };
  const soft = async (fn) => {
    try { return { available: true, ...(await fn()) }; } catch (e) {
      return { available: false, reason: GRANT_ERRORS.has(e.code) ? 'the database account is missing a read permission' : 'could not be loaded' };
    }
  };

  /** AuctionBank's own plan figures: a separate system, shown separately and never combined with Auctions2.0's. */
  async function auctionBankPlans() {
    const n = now();
    const { byType, byExpiryMonth } = await repo.plans(n, addDaysIST(n, 30));
    const types = byType.map((r) => ({
      type: r.t, accounts: num(r.n), noExpiry: num(r.noExpiry), current: num(r.current), expired: num(r.expired), expiringSoon: num(r.expiringSoon),
    })).sort((a, b) => ['PREMIUM', 'FREE', 'NOT_SET'].indexOf(a.type) - ['PREMIUM', 'FREE', 'NOT_SET'].indexOf(b.type));
    const premium = types.find((t) => t.type === 'PREMIUM') ?? { accounts: 0, current: 0, expired: 0, expiringSoon: 0, noExpiry: 0 };
    return {
      source: 'AuctionBank users.account_type + users.plan_expiry_date (separate system, read-only)',
      accounts: types.reduce((s, t) => s + t.accounts, 0),
      premium: { accounts: premium.accounts, current: premium.current, expired: premium.expired, expiringSoon: premium.expiringSoon, noExpiry: premium.noExpiry },
      byType: types,
      expiryByMonth: byExpiryMonth.map((r) => ({ month: r.m, count: num(r.n) })),
      planTablesExist: false,
      asOf: istToIso(n).iso,
    };
  }

  /**
   * Auctions2.0 subscriptions: members of this site (auctionhub_users) and their Premium from this site's own paid
   * orders (auctionhub_payment_orders). Counts only. AuctionBank's figures follow separately under `auctionBank`.
   */
  async function subscriptions() {
    const n = now();
    const { members, t, byExpiryMonth, byMode, modes } = await repo.memberPlans();
    const current = num(t.current);
    const auctionBank = await (async () => {
      try { const b = await auctionBankPlans(); return { available: true, source: b.source, accounts: b.accounts, premium: b.premium, byType: b.byType }; }
      catch (e) { return { available: false, reason: GRANT_ERRORS.has(e.code) ? 'the database account is missing a read permission' : 'could not be loaded' }; }
    })();
    return {
      source: 'Auctions2.0 auctionhub_users + paid auctionhub_payment_orders',
      modes,
      accounts: members,
      premium: { accounts: num(t.buyers), current, expired: num(t.expired), expiringSoon: num(t.expiringSoon), noExpiry: 0 },
      byType: [
        { type: 'PREMIUM', accounts: current, noExpiry: 0, current, expired: 0, expiringSoon: num(t.expiringSoon) },
        { type: 'FREE', accounts: Math.max(members - current, 0), noExpiry: 0, current: 0, expired: 0, expiringSoon: 0 },
      ],
      expiryByMonth: byExpiryMonth.map((r) => ({ month: r.m, count: num(r.n) })),
      byMode: byMode.map((r) => ({ mode: r.mode, buyers: num(r.buyers), orders: num(r.orders) })),
      planTablesExist: true,
      auctionBank,
      asOf: istToIso(n).iso,
    };
  }

  async function paymentSummary() {
    const { totals: t, byStatus, byMonth, byAmount } = await repo.paymentSummary();
    return {
      unit: 'paise',
      total: num(t.total),
      amount: rupees(t.amount) ?? 0,
      withPaymentId: num(t.withPaymentId),
      linkedAccounts: num(t.accounts),
      currencies: num(t.currencies),
      first: istToIso(t.first).iso,
      last: istToIso(t.last).iso,
      byStatus: byStatus.map((r) => ({ status: r.s, count: num(r.n), amount: rupees(r.amount) ?? 0 })),
      byMonth: byMonth.map((r) => ({ month: r.m, count: num(r.n), amount: rupees(r.amount) ?? 0 })),
      pricePoints: byAmount.map((r) => ({ amount: rupees(r.amount), currency: r.currency ?? null, count: num(r.n) })),
    };
  }

  return {
    subscriptions: () => guarded('Plan information')(subscriptions),
    paymentSummary: () => guarded('Payments')(paymentSummary),

    payments: (f) => guarded('Payments')(async () => {
      const { rows, total } = await repo.payments(f);
      return {
        items: rows.map((r) => ({
          id: Number(r.id),
          amount: rupees(r.amount),
          currency: r.currency ?? null,
          status: cleanText(r.status)?.toLowerCase() ?? 'unknown',
          description: cleanText(r.description),
          createdAt: istToIso(r.created_at).iso,
          orderRef: r.orderTail ? `…${r.orderTail}` : null,
          gatewayPaymentRecorded: flag(r.hasPaymentId),
          linkedAccount: flag(r.linkedAccount),
        })),
        meta: { page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) },
      };
    }),

    mediaSummary: () => guarded('Auction media')(async () => {
      const placeholders = [...await getPlaceholders()];
      const { a, img, ntc, types } = await repo.mediaSummary(placeholders);
      return {
        auctions: num(a.total),
        mainImage: num(a.mainImage),
        placeholderImage: num(a.placeholderImage),
        noticeColumn: num(a.noticeColumn),
        withGallery: num(a.withGallery),
        withNoticeFiles: num(a.withNoticeFiles),
        withoutPhoto: num(a.noPhoto),
        withoutNotice: num(a.noNotice),
        imageFiles: num(img.files),
        noticeFiles: num(ntc.files),
        noticeTypes: types.map((t) => ({ type: t.ext || 'unknown', count: num(t.n) })),
      };
    }),

    media: (f) => guarded('Auction media')(async () => {
      const placeholders = await getPlaceholders();
      const { rows, total } = await repo.mediaList(f, [...placeholders]);
      const n = now();
      return {
        items: rows.map((r) => {
          const card = toCard(r, { now: n, placeholders });
          const raw = cleanText(r.image_url);
          return {
            id: card.id, title: card.title, bankName: card.bankName, city: card.city, status: card.status,
            listed: flag(r.is_active),
            thumbnail: card.image,
            mainImage: Boolean(card.image),
            placeholderImage: Boolean(raw && placeholders.has(raw)),
            galleryImages: num(r.gallery),
            noticeColumn: flag(r.noticeColumn),
            noticeFiles: num(r.noticeFiles),
          };
        }),
        meta: { page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) },
      };
    }),

    saved: () => guarded('Saved auctions')(async () => {
      const { t, top } = await repo.saved();
      return {
        total: num(t.total), accounts: num(t.accounts), auctions: num(t.auctions),
        top: top.map((r) => ({
          id: Number(r.id), saves: num(r.n), exists: r.aid != null,
          title: r.aid != null ? toCard(r).title : null,
          city: cleanText(r.city_name) ?? null, bankName: cleanText(r.bank_name), listed: flag(r.is_active),
        })),
        source: 'Auctions2.0 auctionhub_saved_auctions',
        // AuctionBank's saved auctions: a separate system, totals only, never combined with the figures above.
        auctionBank: await repo.legacySaved().then((b) => ({ available: true, total: num(b.total), accounts: num(b.accounts) }))
          .catch((e) => ({ available: false, reason: GRANT_ERRORS.has(e.code) ? 'the database account is missing a read permission' : 'could not be loaded' })),
      };
    }),

    blogs: (f) => guarded('Blogs')(async () => {
      const { rows, total, featured } = await repo.blogs(f);
      return {
        items: rows.map((r) => ({
          id: Number(r.id), title: cleanText(r.title), author: cleanText(r.author), category: cleanText(r.category),
          createdAt: istToIso(r.created_at).iso, featured: flag(r.featured), readTime: cleanText(r.read_time), excerpt: cleanText(r.excerpt),
        })),
        meta: { page: f.page, limit: f.limit, total, featured, totalPages: Math.max(1, Math.ceil(total / f.limit)) },
      };
    }),

    /** Headline figures for the dashboard. Each part fails on its own, so one missing grant never hides the rest. */
    async platform() {
      const [payments, plans, saved, media, blogs] = await Promise.all([
        soft(async () => { const s = await paymentSummary(); return { total: s.total, withPaymentId: s.withPaymentId, amount: s.amount, byStatus: s.byStatus }; }),
        soft(async () => { const s = await subscriptions(); return { premium: s.premium, accounts: s.accounts }; }),
        soft(async () => { const { t } = await repo.saved(); return { total: num(t.total), accounts: num(t.accounts), auctions: num(t.auctions) }; }),
        soft(async () => { const { a } = await repo.mediaSummary([...await getPlaceholders()]); return { auctions: num(a.total), withGallery: num(a.withGallery), withNoticeFiles: num(a.withNoticeFiles), withoutPhoto: num(a.noPhoto) }; }),
        soft(async () => { const { total, featured } = await repo.blogs({ page: 1, limit: 1 }); return { total, featured }; }),
      ]);
      return { payments, plans, saved, media, blogs, generatedAt: new Date().toISOString() };
    },

    adminTableExists: () => repo.adminTableExists().catch(() => null),
  };
}
