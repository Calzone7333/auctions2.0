import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { cn } from '@/utils/format';
import PageImage from '@/components/ui/PageImage';

/**
 * Title band used at the top of inner pages. `crumbs` = [{label, to?}].
 * `image` = a PAGE_IMAGES key: shown beside the title on large screens and below it on small ones.
 */
export default function PageHero({ title, description, crumbs, compact, image, children }) {
  return (
    <section className="relative overflow-hidden bg-brand-900 text-white">
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(224,165,38,0.18),transparent_55%)]" />
      <div className={cn('container-page relative', compact ? 'py-8' : 'py-12 sm:py-16', image && 'grid items-center gap-8 lg:grid-cols-[1fr_minmax(0,520px)]')}>
        <div className="min-w-0">
          {crumbs && <Breadcrumbs items={crumbs} className="mb-3" />}
          <h1 className="text-2xl text-white sm:text-4xl">{title}</h1>
          {description && <p className="mt-3 max-w-2xl text-white/75">{description}</p>}
          {children}
        </div>
        {image && (
          <div className="overflow-hidden rounded-card shadow-card-hover ring-1 ring-white/10">
            <PageImage name={image} eager sizes="(min-width:1024px) 520px, 100vw" className="aspect-[16/9] w-full" />
          </div>
        )}
      </div>
    </section>
  );
}
