import { createContext, useContext } from 'react';

/**
 * What the server said about the signed-in administrator (GET /api/admin/session):
 * { admin: { id, email, fullName, role }, permissions: string[], features: { userDirectory, notifications, writes } }.
 * `admin` comes from `auctionhub_admins` (not the shared users table). Provided by AdminRoute only after the server
 * accepted the session. Used for display and navigation; the server re-checks everything on every API request.
 */
export const AdminSessionContext = createContext(null);

export const useAdminSession = () => useContext(AdminSessionContext);

/** Set while the administrator signs out on purpose, so the redirect says "signed out", not "session ended". */
export const logoutIntent = { current: false };

export const useCan = (permission) => Boolean(useAdminSession()?.permissions?.includes(permission));

/**
 * True only in a development build whose server runs the development preview (no sign-in, read-only, localhost).
 * Always false in a production build: import.meta.env.DEV is the constant false there.
 */
export const useDevPreview = () => {
  const session = useAdminSession();
  return Boolean(import.meta.env.DEV && session?.features?.devPreview === true);
};

/**
 * Whether this administrator can save Add/Edit changes right now, and if not, why (for the disabled Save button).
 * From the server's session (role, ADMIN_WRITES_APPROVED, writer account); the server re-checks on every save.
 */
export const useWriteAccess = () => {
  const session = useAdminSession();
  const preview = useDevPreview();
  const f = session?.features ?? {};
  // import.meta.env.DEV: the bundler drops this branch (and its text) from production builds.
  if (import.meta.env.DEV && preview) return { canWrite: false, reason: 'The development preview has no signed-in administrator, so it can never save. Saving needs an ADMIN or SUPER_ADMIN sign-in.' };
  if (!f.writeRole) return { canWrite: false, reason: 'Your role can view records but not change them. Adding and editing need an ADMIN or SUPER_ADMIN account.' };
  if (!f.writesApproved) return { canWrite: false, reason: "Saving is switched off until the owner approves it (ADMIN_WRITES_APPROVED). Nothing you enter here is saved." };
  if (!f.writerReady) return { canWrite: false, reason: 'The restricted database account for changes is not set up yet, so nothing can be saved.' };
  return f.writes === true ? { canWrite: true, reason: null } : { canWrite: false, reason: 'Saving is not available.' };
};

/**
 * Whether this administrator can upload photo/notice FILES right now, and if not, why. Needs everything saving needs,
 * plus the server's own upload folder (ADMIN_UPLOADS_DIR). Linking files already on the media server still works without it.
 */
export const useUploadAccess = () => {
  const write = useWriteAccess();
  const f = useAdminSession()?.features ?? {};
  if (!write.canWrite) return write;
  return f.uploads === true ? { canWrite: true, reason: null }
    : { canWrite: false, uploadsOff: true, reason: 'File uploads are not set up on this server yet (ADMIN_UPLOADS_DIR). You can still link files already on the media server.' };
};

/**
 * Whether this administrator can change PRICING PLANS right now, and if not, why. Pricing has its own switch
 * (ADMIN_PRICING_WRITES_APPROVED), independent of ADMIN_WRITES_APPROVED, and is SUPER_ADMIN only. From the server's
 * session; the server re-checks on every save.
 */
export const usePricingWriteAccess = () => {
  const session = useAdminSession();
  const preview = useDevPreview();
  const f = session?.features ?? {};
  if (import.meta.env.DEV && preview) return { canWrite: false, reason: 'The development preview has no signed-in administrator, so it can never save. Changing pricing plans needs a SUPER_ADMIN sign-in.' };
  if (session?.admin?.role !== 'SUPER_ADMIN') return { canWrite: false, reason: 'Only SUPER_ADMIN accounts can change pricing plans. You can view them.' };
  if (!f.pricingWritesApproved) return { canWrite: false, reason: 'Changing pricing plans is switched off until the owner approves it (ADMIN_PRICING_WRITES_APPROVED). Nothing you enter here is saved.' };
  if (!f.writerReady) return { canWrite: false, reason: 'The restricted database account for changes is not set up yet, so nothing can be saved.' };
  return f.pricingWrites === true ? { canWrite: true, reason: null } : { canWrite: false, reason: 'Saving is not available.' };
};
