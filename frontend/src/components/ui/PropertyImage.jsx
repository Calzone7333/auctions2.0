import { useState } from 'react';

/** Fade images in once decoded (also when already cached before React attached onLoad). */
const markLoaded = (el) => { if (el?.complete && el.naturalWidth) el.setAttribute('data-loaded', ''); };
const onLoad = (e) => e.currentTarget.setAttribute('data-loaded', '');
import { fallbackImage, CARD_SIZES } from '@/data/images';
import { cn } from '@/utils/format';
import { GopuramPaths } from '@/components/brand/BrandMark';

/**
 * A listing's photo. The database image comes first; when there is none, or it fails to load, a category
 * "Representative image" is shown instead, always badged as such and with its own alt text (never the
 * listing title). If even that fails, a plain brand gradient is shown: no broken-image icon, no loop.
 *
 * Wrap in a `relative` container; the badge is absolutely positioned.
 */
export default function PropertyImage({ src, alt, category, id, className, sizes = CARD_SIZES, eager = false, badgeClassName, onFallback }) {
  const [stage, setStage] = useState({ for: src, value: src ? 'real' : 'fallback' }); // 'real' | 'fallback' | 'none'
  // Reset when the listing's image changes (e.g. gallery thumbnails, list reuse).
  const current = stage.for === src ? stage.value : (src ? 'real' : 'fallback');
  const set = (value) => { setStage({ for: src, value }); if (value !== 'real') onFallback?.(); };

  const loading = eager ? 'eager' : 'lazy';
  if (current === 'real') {
    return <img ref={markLoaded} src={src} alt={alt ?? ''} className={cn('img-reveal', className)} loading={loading} decoding="async" onLoad={onLoad} onError={() => set('fallback')} />;
  }
  const fb = current === 'fallback' ? fallbackImage(category, id) : null;
  if (current === 'fallback' && fb) {
    return (
      <>
        <img src={fb.src} srcSet={fb.srcSet} sizes={sizes} width={fb.width} height={fb.height} alt={fb.alt}
          className={cn('img-reveal', className)} ref={markLoaded} onLoad={onLoad} loading={loading} decoding="async" onError={() => set('none')} data-representative="true" />
        <span className={cn('pointer-events-none absolute bottom-2 left-2 rounded-md bg-ink/75 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm', badgeClassName)}>
          Representative image
        </span>
      </>
    );
  }
  return (
    <div role="img" aria-label="No photo available for this listing" className={cn('grid place-items-center bg-gradient-to-br from-brand-800 to-brand-900', className)}>
      <svg aria-hidden viewBox="0 0 48 48" className="h-2/5 fill-accent-400/40"><GopuramPaths /></svg>
    </div>
  );
}
