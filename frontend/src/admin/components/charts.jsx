import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Table2 } from 'lucide-react';
import { EmptyState, Skeleton } from '@/components/ui';
import { cn, formatCount } from '@/utils/format';
import { Panel } from './feedback';

// One series per chart, so one hue: brand-500 (#335c9b), validated ≥3:1 on white with the dataviz palette checker.
// Identity is carried by text labels, never by colour.
const BAR = 'bg-brand-500';

/** Headline figure. `hint` explains what is counted; `to` makes the whole card a link. */
export function StatCard({ label, value, hint, icon: Icon, to, tone = 'brand', loading }) {
  const tones = { brand: 'bg-brand-50 text-brand-700', accent: 'bg-accent-50 text-accent-600', success: 'bg-success-50 text-success-600', muted: 'bg-slate-100 text-slate-500' };
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        {Icon && <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', tones[tone])}><Icon className="size-4" /></span>}
      </div>
      {loading ? <Skeleton className="mt-2 h-8 w-24" /> : <p className="mt-1 text-2xl font-semibold tracking-tight text-brand-950 tabular-nums">{value}</p>}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </>
  );
  const cls = 'block rounded-card border border-slate-200/80 bg-white p-5 shadow-card';
  return to ? <Link to={to} className={cn(cls, 'transition-shadow hover:shadow-card-hover')}>{body}</Link> : <div className={cls}>{body}</div>;
}

/**
 * Chart panel with a Chart / Table switch, so every figure can also be read as numbers.
 * table: { columns: [{ key, header, align? }], rows: object[] }
 */
export function ChartCard({ title, description, loading, empty, table, actions, children, className, bodyClassName }) {
  const [view, setView] = useState('chart');
  const toggle = table && !loading && !empty && (
    <div className="flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label={`${title} view`}>
      {[['chart', BarChart3, 'Chart'], ['table', Table2, 'Table']].map(([v, Icon, label]) => (
        <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} title={label}
          className={cn('grid size-7 place-items-center rounded-md', view === v ? 'bg-brand-900 text-white' : 'text-slate-500 hover:bg-slate-100')}>
          <Icon className="size-3.5" /><span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
  return (
    <Panel title={title} description={description} className={className} bodyClassName={bodyClassName} actions={<div className="flex items-center gap-2">{actions}{toggle}</div>}>
      {loading ? <Skeleton className="h-48 w-full" />
        : empty ? <EmptyState title="No data for this period" description="Nothing in the database matches this date range." />
          : view === 'table' ? <MiniTable {...table} /> : children}
    </Panel>
  );
}

export function MiniTable({ columns, rows }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-white text-xs text-slate-500">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={cn('py-2 pr-4 font-medium', c.align === 'right' && 'text-right')}>{c.header}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key} className={cn('py-2 pr-4', c.align === 'right' && 'text-right tabular-nums')}>{c.format ? c.format(r[c.key]) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Ranked horizontal bars with the label above and the value at the bar's end (direct labels, no legend).
 * items: [{ key, label, value, to?, hint? }]
 */
/** `className` replaces the list's spacing, e.g. to spread a short list over a stretched card. */
export function BarList({ items, valueLabel = 'auctions', format = formatCount, className = 'space-y-3' }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className={className}>
      {items.map((i) => {
        const pct = Math.max((i.value / max) * 100, i.value > 0 ? 1.5 : 0);
        const label = i.to ? <Link to={i.to} className="hover:text-brand-700 hover:underline">{i.label}</Link> : i.label;
        return (
          <li key={i.key ?? i.label} className="group" title={`${i.label}: ${format(i.value)} ${valueLabel}${i.hint ? ` · ${i.hint}` : ''}`}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-slate-700">{label}</span>
              <span className="shrink-0 font-medium text-slate-900 tabular-nums">{format(i.value)}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100">
              <div className={cn('h-2 rounded-full transition-[filter] group-hover:brightness-110', BAR)} style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const monthName = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
};
const niceMax = (v) => {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / (p / 2)) * (p / 2);
};

/**
 * Vertical columns per month, single series. Hover or keyboard focus shows a tooltip with the exact value.
 * data: [{ month: 'YYYY-MM', value }] · `current` highlights a month (e.g. this month) by label only.
 */
export function ColumnChart({ data, valueLabel = 'auctions', height = 200, current }) {
  const [active, setActive] = useState(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const every = data.length > 18 ? 3 : data.length > 9 ? 2 : 1;
  return (
    <div className="relative" onMouseLeave={() => setActive(null)}>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between pb-6 text-right text-[11px] text-slate-400 tabular-nums" style={{ height }} aria-hidden>
          <span>{formatCount(max)}</span><span>{formatCount(max / 2)}</span><span>0</span>
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between" style={{ height: height - 24 }} aria-hidden>
            {[0, 1, 2].map((i) => <div key={i} className="border-t border-dashed border-slate-200" />)}
          </div>
          <div className="relative flex items-end gap-0.5" style={{ height: height - 24 }} role="list" aria-label={`${valueLabel} per month`}>
            {data.map((d, i) => {
              const h = d.value > 0 ? Math.max((d.value / max) * 100, 1.5) : 0;
              return (
                <div key={d.month} role="listitem" tabIndex={0} aria-label={`${monthName(d.month)} ${d.month.slice(0, 4)}: ${formatCount(d.value)} ${valueLabel}`}
                  onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                  className="group flex h-full flex-1 cursor-default items-end justify-center rounded-sm focus-visible:outline-2">
                  <div className={cn('w-full max-w-8 rounded-t', BAR, active === i ? 'brightness-110' : active != null && 'opacity-60')} style={{ height: `${h}%` }} />
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex h-5 gap-0.5 text-[11px] text-slate-500" aria-hidden>
            {data.map((d, i) => (
              <span key={d.month} className={cn('flex-1 truncate text-center', d.month === current && 'font-semibold text-brand-900')}>
                {i % every === 0 || d.month === current ? monthName(d.month) : ''}
              </span>
            ))}
          </div>
          {active != null && data[active] && (
            <div role="tooltip" className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md bg-brand-950 px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-card-hover"
              style={{ left: `${((active + 0.5) / data.length) * 100}%` }}>
              <span className="font-semibold">{formatCount(data[active].value)}</span> {valueLabel}
              <span className="block text-white/70">{monthName(data[active].month)} {data[active].month.slice(0, 4)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Recent changes list: title, meta line and a status badge on the right. */
export function ActivityList({ items, render }) {
  if (!items?.length) return <p className="py-6 text-center text-sm text-slate-500">No recent activity.</p>;
  return <ul className="divide-y divide-slate-100">{items.map(render)}</ul>;
}
