import { BellOff } from 'lucide-react';
import { Badge, EmptyState } from '@/components/ui';
import { cn, formatDateTime } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { AdminError, LoadingBlock, PageHeader, Unavailable } from '../components/feedback';

const CATEGORY_TONES = { auction: 'brand', user: 'accent', system: 'neutral', security: 'danger' };

/**
 * Admin notifications. The UI is ready for the contract in backend/docs/admin-panel.md
 * (items: { id, category, title, body, createdAt, read }). No notification store exists yet, so the API
 * answers 503 and this page says so. Nothing here is invented.
 */
export default function Notifications() {
  const { data, error, loading, reload } = useAdminQuery(() => adminService.notifications(), []);
  return (
    <>
      <PageHeader title="Notifications" description="Alerts for administrators: auction changes, account events and system notices." />
      {loading ? <LoadingBlock rows={4} />
        : error?.code === 'ADMIN_NOTIFICATIONS_UNAVAILABLE' ? (
          <Unavailable icon={BellOff} title="Notifications aren't available yet">
            <p>{error.message}</p>
            <p className="mt-2">When a notification store is approved, this page will list notifications with their category, time and read/unread state. The required API is documented in backend/docs/admin-panel.md.</p>
          </Unavailable>
        )
          : error ? <AdminError error={error} onRetry={reload} />
            : <NotificationList items={data ?? []} />}
    </>
  );
}

export function NotificationList({ items }) {
  if (!items.length) return <EmptyState icon={BellOff} title="You're all caught up" description="There are no notifications." />;
  return (
    <ul className="divide-y divide-slate-100 rounded-card border border-slate-200/80 bg-white shadow-card">
      {items.map((n) => (
        <li key={n.id} className={cn('flex gap-3 px-5 py-4', !n.read && 'bg-brand-50/40')}>
          <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-accent-500')} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className={cn('text-sm text-brand-950', !n.read && 'font-semibold')}>{n.title}</p>
              <Badge tone={CATEGORY_TONES[n.category] ?? 'neutral'}>{n.category}</Badge>
              <span className="sr-only">{n.read ? 'Read' : 'Unread'}</span>
            </div>
            {n.body && <p className="mt-0.5 text-sm text-slate-600">{n.body}</p>}
            <p className="mt-1 text-xs text-slate-400"><time dateTime={n.createdAt}>{formatDateTime(n.createdAt)}</time></p>
          </div>
        </li>
      ))}
    </ul>
  );
}
