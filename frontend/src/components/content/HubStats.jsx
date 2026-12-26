import { formatCount } from '@/utils/format';
import Skeleton from '@/components/ui/Skeleton';

/** Small figure tiles for hub heroes. items: [{ label, value }] (value null → "—"). */
export default function HubStats({ items, loading }) {
  return (
    <dl className="grid grid-cols-2 gap-3">
      {items.map(({ label, value }) => (
        <div key={label} className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="mt-1 text-3xl font-semibold tracking-tight text-brand-950 tabular-nums">
            {loading ? <Skeleton className="h-8 w-16" /> : value != null ? formatCount(value) : '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}
