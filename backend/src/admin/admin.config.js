// Switches for the admin panel. Both default to OFF and must be set by the owner in backend/.env (read at startup).
const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());

export function readAdminConfig(e = process.env) {
  return {
    isProd: e.NODE_ENV === 'production',
    /**
     * Owner approval that users.role = 'ADMIN' accounts may use the AuctionHub admin panel.
     * The 7 existing ADMIN rows belong to the other application (auth-architecture.md §5.2, decision A7),
     * so this is a policy decision, not a technical one. Until it's set, every admin API answers 503 ADMIN_UNAVAILABLE.
     */
    panelApproved: bool(e.ADMIN_PANEL_APPROVED),
    /**
     * Separate approval for the user directory (other people's names and email addresses).
     * Until it's set, /api/admin/users* answers 503 ADMIN_USERS_UNAVAILABLE and the dashboard shows no user figures.
     */
    userDirectoryApproved: bool(e.ADMIN_USER_DIRECTORY_APPROVED),
    /**
     * Owner approval for Add and Edit (auctions, their images and notices, blogs). Default OFF: every POST/PATCH then
     * answers 503 ADMIN_WRITES_DISABLED. Turn on only after the other application's owner has confirmed public-ID
     * generation, caching, re-imports and permission to modify shared records (docs/admin-add-edit-plan.md §7), and the
     * restricted writer account exists (docs/sql/auctionhub_writer.grants.sql). There is no Delete at any level.
     */
    writesApproved: bool(e.ADMIN_WRITES_APPROVED),
    /**
     * Separate owner approval for adding and editing subscription PRICING PLANS only (auctionhub_pricing_plans,
     * SUPER_ADMIN only). Independent of ADMIN_WRITES_APPROVED, which covers auctions, their media and blogs, and no
     * longer covers pricing. Default OFF: POST/PATCH /pricing/plans then answer 503 PRICING_WRITES_DISABLED.
     * Still needs the restricted writer account with docs/sql/auctionhub_pricing.grants.sql. Plans are never deleted.
     * Selling at the published prices is a further, separate approval (PRICING_APPROVED).
     */
    pricingWritesApproved: bool(e.ADMIN_PRICING_WRITES_APPROVED),
    /**
     * Owner approval for a SUPER_ADMIN to create ADMIN/VIEWER accounts and change their role or status from the panel
     * (/api/admin/admins; adminManagement.service.js). Default OFF: the list still shows for a SUPER_ADMIN, every
     * change answers 503 ADMIN_MANAGEMENT_DISABLED. Uses the admin sign-in account (SELECT/INSERT/UPDATE on
     * auctionhub_admins only), not the writer. SUPER_ADMIN accounts are never created or changed through it.
     */
    managementApproved: bool(e.ADMIN_MANAGEMENT_APPROVED),
  };
}

/** Reserve prices above ₹1,000 Cr are treated as entry errors in totals (same rule as the public stats, D7). */
export const OUTLIER_PRICE = 1e10;
