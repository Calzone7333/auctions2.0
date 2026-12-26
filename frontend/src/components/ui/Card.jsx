import { cn } from '@/utils/format';

/** Surface panel. `hover` adds a gentle lift for clickable cards. */
export default function Card({ className, hover, children, as: Tag = 'div', ...props }) {
  return (
    <Tag className={cn('rounded-card border border-line bg-surface shadow-card', hover && 'lift hover:border-slate-300', className)} {...props}>
      {children}
    </Tag>
  );
}
