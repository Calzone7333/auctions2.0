import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/utils/format';

/** Page numbers with ellipses: 1 … 4 5 [6] 7 8 … 20 */
export function pageList(page, totalPages, spread = 1) {
  const pages = new Set([1, totalPages]);
  for (let p = page - spread; p <= page + spread; p++) if (p >= 1 && p <= totalPages) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  const out = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1] > 1) out.push(p - sorted[i - 1] === 2 ? p - 1 : `gap-${p}`);
    out.push(p);
  });
  return out;
}

const btn = 'inline-flex h-10 min-w-10 items-center justify-center rounded-lg border px-3 text-sm font-medium transition-colors';

export default function Pagination({ page, totalPages, onChange, className }) {
  if (!totalPages || totalPages <= 1) return null;
  const go = (p) => () => onChange(Math.min(Math.max(p, 1), totalPages));
  return (
    <nav aria-label="Pagination" className={cn('flex flex-wrap items-center justify-center gap-1.5', className)}>
      <button type="button" onClick={go(page - 1)} disabled={page <= 1} className={cn(btn, 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-50 disabled:opacity-40')} aria-label="Previous page">
        <ChevronLeft className="size-4" /><span className="hidden sm:inline">Previous</span>
      </button>
      {pageList(page, totalPages).map((p) => (typeof p === 'string' ? (
        <span key={p} className="px-1 text-slate-400" aria-hidden>…</span>
      ) : (
        <button
          key={p}
          type="button"
          onClick={go(p)}
          aria-current={p === page ? 'page' : undefined}
          aria-label={`Page ${p}`}
          className={cn(btn, p === page ? 'border-brand-900 bg-brand-900 text-white' : 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-50', Math.abs(p - page) > 1 && p !== 1 && p !== totalPages && 'hidden sm:inline-flex')}
        >
          {p}
        </button>
      )))}
      <button type="button" onClick={go(page + 1)} disabled={page >= totalPages} className={cn(btn, 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-50 disabled:opacity-40')} aria-label="Next page">
        <span className="hidden sm:inline">Next</span><ChevronRight className="size-4" />
      </button>
    </nav>
  );
}
