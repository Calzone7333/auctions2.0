import { cn } from '@/utils/format';

const tones = {
  neutral: 'bg-slate-100 text-slate-700',
  brand: 'bg-brand-50 text-brand-700',
  accent: 'bg-accent-100 text-accent-700',
  success: 'bg-success-50 text-success-600',
  warning: 'bg-warning-50 text-warning-600',
  danger: 'bg-danger-50 text-danger-600',
};

export default function Badge({ tone = 'neutral', className, children }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone], className)}>{children}</span>;
}

const STATUS = {
  live: { tone: 'success', label: 'Live' },
  upcoming: { tone: 'brand', label: 'Upcoming' },
  closed: { tone: 'neutral', label: 'Closed' },
  tbc: { tone: 'warning', label: 'Date TBC' },
  sold: { tone: 'accent', label: 'Sold' },
  cancelled: { tone: 'danger', label: 'Cancelled' },
};

export function StatusBadge({ status }) {
  const s = STATUS[status] ?? { tone: 'neutral', label: status ?? 'Unknown' };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}
