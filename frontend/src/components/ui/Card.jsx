import { cn } from '@/utils/format';

export default function Card({ className, hover, children, as: Tag = 'div', ...props }) {
  return (
    <Tag className={cn('rounded-card border border-slate-200/80 bg-white shadow-card', hover && 'transition-shadow duration-200 hover:shadow-card-hover', className)} {...props}>
      {children}
    </Tag>
  );
}
