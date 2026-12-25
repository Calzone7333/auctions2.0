import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/utils/format';

const TONES = {
  dark: { list: 'text-white/60', link: 'hover:text-white', current: 'text-white/90' },   // on the navy page hero
  light: { list: 'text-slate-500', link: 'hover:text-brand-700', current: 'text-brand-950' },
};

/**
 * Breadcrumb trail. `items` = [{ label, to? }]; the last item without `to` is the current page.
 * "Home" is added first unless `home={false}`.
 */
export default function Breadcrumbs({ items = [], tone = 'dark', home = true, className }) {
  const t = TONES[tone] ?? TONES.dark;
  const all = home ? [{ label: 'Home', to: '/' }, ...items] : items;
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className={cn('flex flex-wrap items-center gap-1 text-xs', t.list)}>
        {all.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight aria-hidden className="size-3" />}
            {c.to ? <Link to={c.to} className={t.link}>{c.label}</Link> : <span aria-current="page" className={t.current}>{c.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}
