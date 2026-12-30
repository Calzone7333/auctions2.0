/**
 * Audit trail for admin Add/Edit. Design: docs/admin-audit-design.md (table NOT created; owner decision 4).
 *
 * Until `auctionhub_admin_audit` is approved, entries go to the server log as one JSON line each:
 *   [admin-audit] {"at":"2026-12-25 16:40:00.123000","adminId":3,"role":"ADMIN","action":"auction.update",
 *                  "table":"auctions","key":"12001","fields":["title","reservePrice"]}
 * Field NAMES only, never values, so no business or personal data reaches the log.
 * The entry shape is the future table's row, so switching to the table is a new sink, not a new caller.
 */
export const AUDIT_ACTIONS = Object.freeze([
  'auction.create', 'auction.update', 'auction.images.add', 'auction.images.update', 'auction.notices.add', 'auction.notices.update',
  'blog.create', 'blog.update',
  'pricing.create', 'pricing.update',
]);

export function createLogAuditSink(log = (line) => console.info(line)) {
  return (entry) => {
    if (!AUDIT_ACTIONS.includes(entry.action)) throw new Error(`Unknown audit action ${entry.action}`);
    const { at, adminId, role, action, table, key, fields } = entry;
    log(`[admin-audit] ${JSON.stringify({ at, adminId, role, action, table, key, fields })}`);
  };
}
