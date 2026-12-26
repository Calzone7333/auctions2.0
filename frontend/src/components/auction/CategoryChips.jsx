import { NavLink } from 'react-router-dom';
import { cn, formatCount } from '@/utils/format';
import Skeleton from '@/components/ui/Skeleton';

/**
 * Horizontal, scrollable row of category links with optional live counts.
 * items: [{ key, label, to, icon?, count?, end? }]. `active` overrides NavLink matching (for query-string links).
 */
export default function CategoryChips({ items, loading, label = 'Categories', active, className }) {
  return (
    <nav aria-label={label} className={cn('-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1', className)}>
      {items.map(({ key, label: text, to, icon: Icon, count, end }) => (
        <NavLink
          key={key}
          to={to}
          end={end}
          aria-current={active ? (active === key ? 'page' : undefined) : undefined}
          className={({ isActive }) => {
            const on = active ? active === key : isActive;
            return cn(
              'inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-all duration-200',
              on ? 'border-brand-900 bg-brand-900 text-white shadow-sm dark:border-brand-500 dark:bg-brand-500'
                : 'border-line bg-surface text-slate-700 hover:-translate-y-px hover:border-brand-300 hover:text-brand-950',
            );
          }}
        >
          {Icon && <Icon className="size-4" />}
          {text}
          {loading ? <Skeleton className="h-3.5 w-6 rounded-full" />
            : count != null && <span className="rounded-full bg-black/5 px-1.5 text-xs tabular-nums dark:bg-white/10">{formatCount(count)}</span>}
        </NavLink>
      ))}
    </nav>
  );
}
