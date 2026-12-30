import { Construction, FlaskConical, Lock } from 'lucide-react';
import { Badge, Button } from '@/components/ui';

/**
 * Development preview banner. Rendered only when useDevPreview() is true, which can only happen in a development
 * build (`vite`) whose backend runs ADMIN_DEV_PREVIEW on localhost. See backend/src/admin/devPreview.js.
 */
export function DevPreviewBanner() {
  return (
    <div role="status" className="border-b border-warning-600/30 bg-warning-50 px-4 py-2.5 text-sm text-brand-950 sm:px-6 lg:px-8">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        <strong className="font-semibold">Development preview</strong>
        <span>No sign-in · read-only · this computer only · real database figures, no personal details.</span>
        <span className="text-slate-700">Not available in production builds. Admin sign-in is unchanged.</span>
      </p>
    </div>
  );
}

/** Small label for screens and controls that only preview a future change (nothing is saved). */
export const PreviewBadge = ({ children = 'Preview only' }) => <Badge tone="warning">{children}</Badge>;

/**
 * Explains why a change can't be made yet. Used on every add / edit / publish / delete / admin-account control.
 * The panel has no write endpoint: every one is waiting for owner approval (backend/docs/admin-management-plan.md §5).
 */
export function PreviewNotice({ title = 'Preview only: nothing is saved', children }) {
  return (
    <div className="mb-6 flex gap-3 rounded-card border border-warning-600/30 bg-warning-50 p-4 text-sm text-brand-950">
      <Construction className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-1 text-slate-700">
          {children ?? 'This screen shows how the change will work. The admin panel is read-only: changes are coming after approval, and saving is switched off on the server.'}
        </p>
      </div>
    </div>
  );
}

/** A visible but disabled write action ("Coming after approval"). Never calls the API. */
export function PreviewActionButton({ icon = Lock, children, variant = 'outline', size = 'sm', reason = 'Read-only mode: coming after approval', ...props }) {
  return (
    <Button type="button" size={size} variant={variant} icon={icon} disabled aria-disabled="true" title={reason} {...props}>
      {children}
    </Button>
  );
}
