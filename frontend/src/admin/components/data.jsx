import { useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Search, X } from 'lucide-react';
import { EmptyState, Pagination, Skeleton } from '@/components/ui';
import { fieldClass } from '@/components/ui/Input';
import { cn, formatCount } from '@/utils/format';
import { PAGE_SIZES } from '../config';
import { AdminError } from './feedback';

/**
 * Table for admin lists.
 *   columns: [{ key, header, render?(row), sortKey?, align?: 'right', className?, hideBelow?: 'sm'|'md'|'lg', sticky?: 'right' }]
 *   sort: { key, order } · onSort(sortKey) toggles. Sortable headers are buttons with aria-sort on the <th>.
 *   sticky: 'right' pins that column (e.g. View) to the right edge while the other columns scroll sideways.
 *   stickyHeader: the table scrolls inside its own box (up to the window height) and the header row stays on top.
 * Both are opt-in: tables that don't set them render exactly as before.
 * Loading shows skeleton rows in the table's shape; error and empty states replace the body.
 */
// Separators are inset shadows: with border-collapse a real border scrolls away from a sticky cell.
const STICKY_RIGHT = 'sticky right-0 shadow-[inset_1px_0_0_var(--color-slate-200),-6px_0_8px_-6px_rgb(15_23_42/0.12)]';
const STICKY_HEAD = 'sticky top-0 bg-slate-50 shadow-[inset_0_-1px_0_var(--color-slate-200)]';

export function DataTable({ columns, rows, rowKey = (r) => r.id, loading, error, onRetry, sort, onSort, empty, caption, stickyHeader = false }) {
  const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' };
  if (error) return <AdminError error={error} onRetry={onRetry} />;
  if (!loading && rows?.length === 0) return empty ?? <EmptyState title="Nothing matches these filters" description="Try removing a filter or searching for something else." />;
  const pinned = (c) => c.sticky === 'right';
  const bodyCell = (c) => pinned(c) && cn(STICKY_RIGHT, 'z-[1] bg-slate-50 group-hover:bg-slate-100');
  const headCell = (c) => cn(stickyHeader && STICKY_HEAD, stickyHeader && 'z-[2]', pinned(c) && cn(STICKY_RIGHT, stickyHeader ? 'z-[3] shadow-[inset_1px_-1px_0_var(--color-slate-200),-6px_0_8px_-6px_rgb(15_23_42/0.12)]' : 'z-[1]', 'bg-slate-50'));
  return (
    <div className={cn('rounded-card border border-slate-200/80 bg-white shadow-card', stickyHeader ? 'max-h-[calc(100dvh-7rem)] overflow-auto overscroll-x-contain' : 'overflow-x-auto')}>
      <table className="w-full min-w-[640px] text-left text-sm" aria-busy={loading || undefined}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className={cn('text-xs font-semibold tracking-wide text-slate-500 uppercase', stickyHeader ? 'bg-slate-50' : 'border-b border-slate-200 bg-slate-50/80')}>
          <tr>
            {columns.map((c) => {
              const active = sort && c.sortKey && sort.key === c.sortKey;
              const ariaSort = active ? (sort.order === 'asc' ? 'ascending' : 'descending') : c.sortKey ? 'none' : undefined;
              const Icon = active ? (sort.order === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown;
              return (
                <th key={c.key} scope="col" aria-sort={ariaSort} className={cn('px-4 py-3 whitespace-nowrap', c.align === 'right' && 'text-right', hide[c.hideBelow], headCell(c))}>
                  {c.sortKey && onSort ? (
                    <button type="button" onClick={() => onSort(c.sortKey)} className={cn('inline-flex items-center gap-1 rounded uppercase hover:text-brand-900', active && 'text-brand-900')}>
                      {c.header}<Icon aria-hidden className={cn('size-3.5', !active && 'opacity-40')} />
                    </button>
                  ) : c.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading
            ? Array.from({ length: 8 }, (_, i) => (
              <tr key={`sk-${i}`}>{columns.map((c) => <td key={c.key} className={cn('px-4 py-3.5', hide[c.hideBelow], bodyCell(c))}><Skeleton className="h-4 w-full max-w-40" /></td>)}</tr>
            ))
            : rows.map((r) => (
              <tr key={rowKey(r)} className="group hover:bg-slate-50/70">
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-4 py-3 align-middle', c.align === 'right' && 'text-right tabular-nums', c.className, hide[c.hideBelow], bodyCell(c))}>
                    {c.render ? c.render(r) : r[c.key] ?? '—'}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** Toggle helper for DataTable.onSort → { sort, order } for useUrlState: same column flips order, a new column starts at its default. */
export const nextSort = (current, key, defaultOrder = 'desc') =>
  ({ sort: key, order: current.key === key ? (current.order === 'asc' ? 'desc' : 'asc') : defaultOrder });

/** "Showing 26–50 of 11,588", page-size select and page buttons. */
export function TableFooter({ meta, onPage, onLimit }) {
  if (!meta || !meta.total) return null;
  const start = (meta.page - 1) * meta.limit + 1;
  const end = Math.min(meta.page * meta.limit, meta.total);
  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-3 text-sm text-slate-600 md:flex-row">
      <div className="flex items-center gap-3">
        <span>Showing <strong className="font-medium text-slate-900">{formatCount(start)}–{formatCount(end)}</strong> of <strong className="font-medium text-slate-900">{formatCount(meta.total)}</strong></span>
        {onLimit && (
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            Rows
            <select value={meta.limit} onChange={(e) => onLimit(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700">
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
      </div>
      <Pagination page={meta.page} totalPages={meta.totalPages} onChange={onPage} />
    </div>
  );
}

/**
 * Search box that reports after typing pauses (debounced). Enter applies at once; the clear button resets.
 * `minLength` matches the API (shorter text isn't sent and a hint says why).
 */
export function SearchInput({ value, onChange, placeholder = 'Search', label = 'Search', minLength = 0, delay = 350, className }) {
  const id = useId();
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  const tooShort = text.trim().length > 0 && text.trim().length < minLength;

  useEffect(() => {
    const t = text.trim();
    if (t === (value ?? '') || (t && t.length < minLength)) return undefined;
    const h = setTimeout(() => onChange(t), delay);
    return () => clearTimeout(h);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
        <input id={id} type="search" value={text} placeholder={placeholder} autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !tooShort) onChange(text.trim()); }}
          aria-describedby={tooShort ? `${id}-hint` : undefined}
          className={cn(fieldClass, 'py-2 pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden')} />
        {text && (
          <button type="button" onClick={() => { setText(''); onChange(''); }} aria-label="Clear search"
            className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="size-4" />
          </button>
        )}
      </div>
      {tooShort && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">Type at least {minLength} characters.</p>}
    </div>
  );
}

/** Compact labelled select for filter bars. options: [{ value, label }] */
export function FilterSelect({ label, value, onChange, options, className }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-500">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cn(fieldClass, 'py-2 pr-8')}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/** From / to date inputs (YYYY-MM-DD). Rejects a "from" after "to" before anything is sent. */
export function DateRangeFilter({ from, to, onChange, label = 'Auction date', className }) {
  const id = useId();
  const invalid = from && to && from > to;
  return (
    <fieldset className={className}>
      <legend className="mb-1 block text-xs font-medium text-slate-500">{label}</legend>
      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-from`} className="sr-only">From</label>
        <input id={`${id}-from`} type="date" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} className={cn(fieldClass, 'py-2')} aria-invalid={invalid || undefined} />
        <span className="text-slate-400" aria-hidden>–</span>
        <label htmlFor={`${id}-to`} className="sr-only">To</label>
        <input id={`${id}-to`} type="date" value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} className={cn(fieldClass, 'py-2')} aria-invalid={invalid || undefined} />
      </div>
      {invalid && <p role="alert" className="mt-1 text-xs text-danger-600">The start date must be on or before the end date.</p>}
    </fieldset>
  );
}

/** Row of filters above a table; wraps on small screens. */
export function FilterBar({ children, onReset, active }) {
  return (
    <div className="mb-4 rounded-card border border-slate-200/80 bg-white p-4 shadow-card">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">{children}</div>
      {onReset && active > 0 && (
        <button type="button" onClick={onReset} className="mt-3 text-xs font-medium text-brand-700 hover:text-brand-900">
          Clear {active} filter{active === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );
}
