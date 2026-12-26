import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { cn } from '@/utils/format';
import PageImage from '@/components/ui/PageImage';
import { GopuramPaths } from '@/components/brand/BrandMark';

/**
 * Title band at the top of inner pages (light-first). `crumbs` = [{label, to?}].
 * `eyebrow` = small label above the title. `image` = a PAGE_IMAGES key shown beside the title.
 * `aside` = custom content on the right (instead of an image).
 */
export default function PageHero({ title, description, crumbs, compact, image, eyebrow, aside, children }) {
  const side = aside ?? (image && (
    <div className="hidden overflow-hidden rounded-2xl border border-line shadow-card md:block">
      <PageImage name={image} eager sizes="(min-width:1024px) 400px, 45vw" className="aspect-[2/1] w-full" />
    </div>
  ));
  return (
    <section className="page-hero relative overflow-hidden border-b border-line bg-[radial-gradient(ellipse_at_top_right,rgb(224_165_38/0.12),transparent_55%),linear-gradient(to_bottom,var(--color-surface),var(--color-canvas))]">
      {/* Faint gopuram silhouette: brand texture, purely decorative */}
      <svg aria-hidden viewBox="0 0 48 48" className="pointer-events-none absolute -right-6 -bottom-10 hidden h-[15rem] fill-brand-900/[0.035] md:block dark:fill-white/[0.03]">
        <GopuramPaths />
      </svg>
      <div className={cn('container-page relative', compact ? 'py-6 sm:py-8' : 'py-7 sm:py-10', side && 'grid items-center gap-8 md:grid-cols-[1fr_minmax(0,22rem)] lg:grid-cols-[1fr_minmax(0,25rem)]')}>
        <div className="min-w-0 animate-fade-up">
          {crumbs && <Breadcrumbs items={crumbs} tone="light" className="mb-3" />}
          {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
          <h1 className={cn('max-w-3xl', compact ? 'text-2xl sm:text-3xl' : 'text-[1.75rem] leading-tight sm:text-4xl')}>{title}</h1>
          {description && <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600">{description}</p>}
          {children}
        </div>
        {side && <div className="animate-fade-up [animation-delay:120ms]">{side}</div>}
      </div>
    </section>
  );
}
