import { useEffect, useId, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BUDGETS } from '@/data/categories';
import { FILTER_CATEGORIES, RESIDENTIAL_SUBTYPES, countFor, normalizeSubtypes } from '@/config/taxonomy';
import { formatCount } from '@/utils/format';
import { Button, Input, Select } from '@/components/ui';

const withCount = (label, count) => (count != null ? `${label} (${formatCount(count)})` : label);

/**
 * Filter panel. `values` are the current URL filters; `onChange(patch)` updates them.
 * `options` = GET /api/auctions/filters data (may be null while loading or on error).
 * `showSubtypes` adds the Residential "Property type" checkboxes (URL value: subtype=apartment,duplex).
 * `subtypeCounts` = [{ value, label, count }] for the current filters (GET /api/catalog/facets); when missing,
 * the all-time counts from `options.residentialSubtypes` are used instead.
 */
export default function AuctionFilters({ values, options, onChange, onClear, activeCount, hide = [], showSubtypes = false, subtypeCounts }) {
  const [q, setQ] = useState(values.q ?? '');
  useEffect(() => setQ(values.q ?? ''), [values.q]);

  const cats = options?.categories ?? [];
  const categoryOptions = [{ value: '', label: 'All categories' }, ...FILTER_CATEGORIES
    .map((c) => ({ ...c, count: options ? countFor(c.value, cats).count : null }))
    .filter((c) => !options || c.count > 0 || values.category === c.value)
    .map((c) => ({ value: c.value, label: withCount(c.label, c.count) }))];
  // Old links may still use a fine-grained slug (e.g. ?category=houses): keep it selectable.
  if (values.category && !categoryOptions.some((o) => o.value === values.category)) categoryOptions.push({ value: values.category, label: values.category });
  const cityOptions = [{ value: '', label: options ? 'All cities' : 'Loading cities…' }, ...(options?.cities ?? []).map((c) => ({ value: c.value, label: withCount(c.label, c.count) }))];
  if (values.city && !cityOptions.some((o) => o.value === values.city)) cityOptions.push({ value: values.city, label: values.city });
  const bankOptions = [{ value: '', label: options ? 'All banks' : 'Loading banks…' }, ...(options?.banks ?? []).map((b) => ({ value: b.value, label: withCount(b.label, b.count) }))];
  if (values.bank && !bankOptions.some((o) => o.value === values.bank)) bankOptions.push({ value: values.bank, label: values.bank });
  const possessionOptions = [{ value: '', label: 'Any possession' }, ...(options?.possession ?? [
    { value: 'physical', label: 'Physical' }, { value: 'symbolic', label: 'Symbolic' },
  ]).map((p) => ({ value: p.value, label: withCount(p.label, p.count) }))];

  const budget = `${values.minPrice ?? ''}-${values.maxPrice ?? ''}`;
  const budgetOptions = BUDGETS.some((b) => b.value === budget) || budget === '-'
    ? BUDGETS
    : [...BUDGETS, { value: budget, label: 'Custom range' }];

  const submitQ = (e) => {
    e.preventDefault();
    const v = q.trim();
    if (v.length === 1) return; // API needs at least 2 characters
    onChange({ q: v });
  };
  const set = (key) => (e) => onChange({ [key]: e.target.value });

  const subtypeLabelId = useId();
  const selectedSubtypes = values.subtype ? values.subtype.split(',') : [];
  const countsByValue = Object.fromEntries((subtypeCounts ?? options?.residentialSubtypes ?? []).map((t) => [t.value, t]));
  const subtypes = RESIDENTIAL_SUBTYPES.map((t) => ({ ...t, label: countsByValue[t.value]?.label ?? t.label, count: countsByValue[t.value]?.count }));
  const toggleSubtype = (value, on) => onChange({
    subtype: normalizeSubtypes((on ? [...selectedSubtypes, value] : selectedSubtypes.filter((v) => v !== value)).join(',')),
  });

  return (
    <div className="space-y-4">
      <form onSubmit={submitQ} role="search" className="space-y-1.5">
        <Input
          label="Keyword" icon={Search} placeholder="Locality, city, bank or property ID" value={q} maxLength={100}
          onChange={(e) => setQ(e.target.value)}
          hint={q.trim().length === 1 ? 'Type at least 2 characters.' : 'Press Enter to search.'}
        />
      </form>
      {!hide.includes('category') && <Select label="Category" value={values.category ?? ''} onChange={set('category')} options={categoryOptions} />}
      {showSubtypes && (
        <div role="group" aria-labelledby={subtypeLabelId}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span id={subtypeLabelId} className="text-sm font-medium text-slate-700">Property type</span>
            {selectedSubtypes.length > 0 && (
              <button type="button" aria-label="Clear property type" onClick={() => onChange({ subtype: '' })} className="rounded text-xs font-medium text-brand-700 hover:text-brand-900 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
                Clear
              </button>
            )}
          </div>
          <div className="space-y-0.5 rounded-lg border border-line bg-surface p-1">
            {subtypes.map((t) => (
              <label key={t.value} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm text-slate-700 transition-colors hover:bg-surface-2 lg:py-1.5">
                <input
                  type="checkbox" className="size-4 shrink-0 rounded border-slate-300 accent-brand-700"
                  checked={selectedSubtypes.includes(t.value)} onChange={(e) => toggleSubtype(t.value, e.target.checked)}
                />
                <span className="min-w-0 flex-1">{t.label}</span>
                {t.count != null && <span className="text-xs tabular-nums text-slate-500">{formatCount(t.count)}</span>}
              </label>
            ))}
          </div>
        </div>
      )}
      <Select label="City" value={values.city ?? ''} onChange={set('city')} options={cityOptions} />
      <Select
        label="Reserve price" value={budget === '-' ? '' : budget} options={budgetOptions}
        onChange={(e) => { const [minPrice = '', maxPrice = ''] = e.target.value.split('-'); onChange({ minPrice, maxPrice }); }}
      />
      <div className="grid grid-cols-2 gap-3">
        <Input label="Auction from" type="date" value={values.from ?? ''} max={values.to || undefined} onChange={set('from')} />
        <Input label="Auction to" type="date" value={values.to ?? ''} min={values.from || undefined} onChange={set('to')} />
      </div>
      <Select label="Bank" value={values.bank ?? ''} onChange={set('bank')} options={bankOptions} />
      <Select label="Possession" value={values.possession ?? ''} onChange={set('possession')} options={possessionOptions} />
      {activeCount > 0 && (
        <Button type="button" variant="ghost" icon={X} className="w-full" onClick={onClear}>Clear {activeCount} filter{activeCount > 1 ? 's' : ''}</Button>
      )}
    </div>
  );
}
