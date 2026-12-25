import { Lock } from 'lucide-react';
import { useCan } from '../context/AdminSessionContext';
import { Unavailable } from './feedback';

/**
 * Renders children only if the server granted `permission` (from GET /api/admin/session).
 * UX only: the API refuses the same requests on its own. `fallback` replaces the default notice.
 */
export default function PermissionGuard({ permission, fallback, children }) {
  if (useCan(permission)) return children;
  return fallback ?? (
    <Unavailable icon={Lock} title="Not enabled for this panel">
      This section needs a permission that hasn&apos;t been switched on. See backend/docs/admin-panel.md for what has to be approved.
    </Unavailable>
  );
}
