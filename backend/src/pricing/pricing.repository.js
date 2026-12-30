/**
 * SQL for auctionhub_pricing_plans (migration 005). Every value goes through `?` placeholders.
 * `q` is any { query(sql, params) → [rows, …] } (a pool, a connection, or the read-only pool adapter).
 */
export const PLAN_COLUMNS = Object.freeze({
  slug: 'slug', name: 'name', description: 'description', priceInr: 'price_inr', originalPriceInr: 'original_price_inr', durationMonths: 'duration_months',
  features: 'features', badge: 'badge', sortOrder: 'sort_order', enabled: 'is_enabled', visible: 'is_visible',
});
const SELECT = `SELECT id, slug, name, description, price_inr, original_price_inr, duration_months, features, badge, sort_order,
  is_enabled, is_visible, version, created_by, updated_by,
  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at, DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
  FROM auctionhub_pricing_plans`;

const features = (v) => {
  if (Array.isArray(v)) return v.map(String);
  try { const a = JSON.parse(v ?? '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; }
};

/** DB row → plan object (camelCase). */
export const toPlan = (r) => r && ({
  id: Number(r.id),
  slug: r.slug,
  name: r.name,
  description: r.description ?? null,
  priceInr: Number(r.price_inr),
  /** Struck-through price, or null. The discount is always derived from it (pricing.config.js discountPercent). */
  originalPriceInr: r.original_price_inr == null ? null : Number(r.original_price_inr),
  durationMonths: Number(r.duration_months),
  features: features(r.features),
  badge: r.badge ?? null,
  sortOrder: Number(r.sort_order),
  enabled: Number(r.is_enabled) === 1,
  visible: Number(r.is_visible) === 1,
  version: Number(r.version),
  createdBy: r.created_by == null ? null : Number(r.created_by),
  updatedBy: r.updated_by == null ? null : Number(r.updated_by),
  createdAt: r.created_at ?? null,
  updatedAt: r.updated_at ?? null,
});

const rows = async (q, sql, params) => (await q.query(sql, params))[0];
const ORDER = 'ORDER BY sort_order, price_inr, id';

export const pricingRepository = {
  /** Shown on the Pricing page and offered at checkout: enabled AND visible. */
  async publicPlans(q) {
    return (await rows(q, `${SELECT} WHERE is_enabled = 1 AND is_visible = 1 ${ORDER} LIMIT 24`, [])).map(toPlan);
  },
  /** Every plan, for the admin panel. */
  async allPlans(q) {
    return (await rows(q, `${SELECT} ${ORDER} LIMIT 200`, [])).map(toPlan);
  },
  async plan(q, id) {
    return toPlan((await rows(q, `${SELECT} WHERE id = ? LIMIT 1`, [id]))[0]);
  },
  async planIdBySlug(q, slug) {
    const [r] = await rows(q, 'SELECT id FROM auctionhub_pricing_plans WHERE slug = ? LIMIT 1', [slug]);
    return r ? Number(r.id) : null;
  },
  /** values: column → value (features already JSON text). Returns the new id. */
  async insert(conn, values) {
    const cols = Object.keys(values);
    const [res] = await conn.query(
      `INSERT INTO auctionhub_pricing_plans (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => values[c]),
    );
    return Number(res.insertId);
  },
  /** Only if the row is still at `version`; bumps the version. → true when this call changed it. */
  async update(conn, id, version, values) {
    const cols = Object.keys(values);
    const [res] = await conn.query(
      `UPDATE auctionhub_pricing_plans SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')}, version = version + 1
        WHERE id = ? AND version = ?`,
      [...cols.map((c) => values[c]), id, version],
    );
    return res.affectedRows === 1;
  },
};
