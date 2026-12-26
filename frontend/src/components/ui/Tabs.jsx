import { useId, useRef } from 'react';
import { cn } from '@/utils/format';

/**
 * Accessible tabs (WAI-ARIA tabs pattern: roving focus, arrow keys, Home/End).
 * items: [{ id, label, icon?, count? }]. Renders only the tab bar; pair the selected content
 * with <TabPanel> so screen readers link the two. Styling matches the status tabs on listing pages.
 */
export default function Tabs({ items, value, onChange, label, className }) {
  const base = useId();
  const refs = useRef({});
  const move = (e, i) => {
    const keys = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: items.length - 1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const next = items[(keys[e.key] + items.length) % items.length];
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cn('flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1 shadow-card', className)}>
      {items.map((t, i) => {
        const selected = t.id === value;
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[t.id] = el; }}
            type="button"
            role="tab"
            id={`${base}-tab-${t.id}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => move(e, i)}
            className={cn('inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-all duration-200',
              selected ? 'bg-brand-900 text-white shadow-sm dark:bg-brand-500' : 'text-slate-600 hover:bg-surface-2 hover:text-brand-950')}
          >
            {t.icon && <t.icon className="size-4" aria-hidden />}
            {t.label}
            {t.count != null && <span className={cn('rounded-full px-1.5 text-xs tabular-nums', selected ? 'bg-white/15' : 'bg-surface-2')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The panel for the selected tab, labelled with the selected tab's text. */
export function TabPanel({ label, children, className }) {
  return <div role="tabpanel" aria-label={label} tabIndex={0} className={cn('focus-visible:outline-offset-4', className)}>{children}</div>;
}
