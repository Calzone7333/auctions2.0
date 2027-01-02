/**
 * Audit trail for admin Add/Edit. Design: docs/admin-audit-design.md (table NOT created; owner decision 4).
 *
 * Until `auctionhub_admin_audit` is approved, entries go to the server log as one JSON line each:
 *   [admin-audit] {"at":"2026-12-25 16:40:00.123000","adminId":3,"role":"ADMIN","action":"auction.update",
 *                  "table":"auctions","key":"12001","fields":["title","reservePrice"]}
 * Field NAMES only, never values, so no business or personal data reaches the log.
 * Sign-in and admin-account events (31 Dec 2026) use the same line; `outcome` is a short reason CODE for refusals
 * (e.g. ADMIN_INVALID_CREDENTIALS). No email address, password, token or IP address is ever written: an unknown
 * email is logged as adminId null with outcome UNKNOWN_ACCOUNT.
 * The entry shape is the future table's row, so switching to the table is a new sink, not a new caller.
 */
export const AUDIT_ACTIONS = Object.freeze([
  'auction.create', 'auction.update', 'auction.images.add', 'auction.images.update', 'auction.notices.add', 'auction.notices.update',
  'uploads.images.add', 'uploads.notices.add',
  'blog.create', 'blog.update',
  'pricing.create', 'pricing.update',
  // Admin sign-in (adminAuth.service.js / adminSetup.service.js)
  'admin.login', 'admin.login.failed', 'admin.logout', 'admin.password.change', 'admin.password.change.failed', 'admin.setup',
  // Admin account management by a SUPER_ADMIN (adminManagement.service.js)
  'admins.create', 'admins.role', 'admins.status',
]);

export function createLogAuditSink(log = (line) => console.info(line)) {
  return (entry) => {
    if (!AUDIT_ACTIONS.includes(entry.action)) throw new Error(`Unknown audit action ${entry.action}`);
    const { at, adminId, role, action, table, key, fields, outcome } = entry;
    log(`[admin-audit] ${JSON.stringify({ at, adminId, role, action, table, key, fields, outcome })}`);
  };
}
