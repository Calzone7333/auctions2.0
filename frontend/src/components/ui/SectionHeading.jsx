import { cn } from '@/utils/format';

export default function SectionHeading({ eyebrow, title, description, action, align = 'left', className }) {
  return (
    <div className={cn('mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', align === 'center' && 'items-center text-center sm:flex-col sm:items-center', className)}>
      <div className={cn(align === 'center' && 'mx-auto max-w-2xl')}>
        {eyebrow && <p className="eyebrow mb-3">{eyebrow}</p>}
        <h2 className="text-2xl sm:text-[2rem] sm:leading-tight">{title}</h2>
        {description && <p className="mt-3 max-w-2xl text-slate-600">{description}</p>}
      </div>
      {action && <div className="shrink-0 whitespace-nowrap">{action}</div>}
    </div>
  );
}
