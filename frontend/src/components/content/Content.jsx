import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Info, TriangleAlert, ArrowRight } from 'lucide-react';
import { cn } from '@/utils/format';

/** Numbered steps. items = [{ title, body, icon? }] */
export function StepList({ items, className }) {
  return (
    <ol className={cn('relative space-y-6', className)}>
      {items.map((s, i) => {
        const Icon = s.icon;
        return (
          <li key={s.title} className="relative flex gap-5">
            {i < items.length - 1 && <span aria-hidden className="absolute top-12 bottom-[-1.5rem] left-6 w-px bg-brand-100" />}
            <span className="relative z-10 grid size-12 shrink-0 place-items-center rounded-full bg-brand-900 text-accent-300 shadow-card">
              {Icon ? <Icon className="size-5" /> : <span className="font-semibold">{i + 1}</span>}
            </span>
            <div className="pt-1">
              <p className="text-xs font-semibold tracking-widest text-accent-600 uppercase">Step {i + 1}</p>
              <h3 className="mt-0.5 text-lg">{s.title}</h3>
              <div className="mt-1.5 text-sm leading-relaxed text-slate-600">{s.body}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Accessible accordion (button + region). items = [{ q, a }] */
export function Accordion({ items, defaultOpen = -1 }) {
  const [open, setOpen] = useState(defaultOpen);
  const base = useId();
  return (
    <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">
      {items.map((it, i) => {
        const isOpen = open === i;
        const btn = `${base}-b${i}`; const panel = `${base}-p${i}`;
        return (
          <div key={it.q}>
            <h3 className="text-base">
              <button id={btn} type="button" aria-expanded={isOpen} aria-controls={panel} onClick={() => setOpen(isOpen ? -1 : i)}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-brand-950 transition-colors hover:bg-surface-2 sm:text-base">
                {it.q}
                <ChevronDown className={cn('size-5 shrink-0 text-slate-400 transition-transform duration-300', isOpen && 'rotate-180 text-accent-500')} />
              </button>
            </h3>
            <div className={cn('grid transition-[grid-template-rows] duration-300 ease-out', isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
              <div id={panel} role="region" aria-labelledby={btn} inert={!isOpen} aria-hidden={!isOpen} className="overflow-hidden">
                <div className="px-5 pb-5 text-sm leading-relaxed text-slate-600">{it.a}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Callout({ tone = 'info', title, children, className }) {
  const warn = tone === 'warning';
  const Icon = warn ? TriangleAlert : Info;
  return (
    <div className={cn('flex gap-3 rounded-card border p-5', warn ? 'border-warning-600/20 bg-warning-50' : 'border-brand-100 bg-brand-50', className)}>
      <Icon className={cn('mt-0.5 size-5 shrink-0', warn ? 'text-warning-600' : 'text-brand-600')} />
      <div className="text-sm leading-relaxed text-slate-700">
        {title && <p className="font-semibold text-brand-950">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** Icon + title + text tile. */
export function Feature({ icon: Icon, title, children }) {
  return (
    <div className="rounded-card border border-line bg-surface p-6 shadow-card lift">
      <span className="grid size-11 place-items-center rounded-xl bg-accent-50 text-accent-600"><Icon className="size-5" /></span>
      <h3 className="mt-4 text-base">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

export function LinkCard({ to, icon: Icon, title, description }) {
  return (
    <Link to={to} className="group flex items-start gap-4 rounded-card border border-line bg-surface p-5 shadow-card lift">
      {Icon && <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon className="size-5" /></span>}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 font-semibold text-brand-950">{title}<ArrowRight className="size-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-accent-500" /></span>
        {description && <span className="mt-0.5 block text-sm text-slate-500">{description}</span>}
      </span>
    </Link>
  );
}

/** Navy call-to-action band. */
export function CtaBand({ title, description, children }) {
  return (
    <section className="relative overflow-hidden rounded-card bg-ink px-6 py-12 text-center text-white sm:px-12">
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgba(224,165,38,0.2),transparent_60%)]" />
      <div className="relative">
        <h2 className="text-2xl text-white">{title}</h2>
        {description && <p className="mx-auto mt-2 max-w-xl text-white/75">{description}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
      </div>
    </section>
  );
}
