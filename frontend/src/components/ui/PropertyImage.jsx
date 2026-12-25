import { useState } from 'react';
import { fallbackImage, CARD_SIZES } from '@/data/images';
import { cn } from '@/utils/format';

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
    return <img src={src} alt={alt ?? ''} className={className} loading={loading} decoding="async" onError={() => set('fallback')} />;
  }
  if (current === 'fallback') {
    const fb = fallbackImage(category, id);
    return (
      <>
        <img src={fb.src} srcSet={fb.srcSet} sizes={sizes} width={fb.width} height={fb.height} alt={fb.alt}
          className={className} loading={loading} decoding="async" onError={() => set('none')} data-representative="true" />
        <span className={cn('pointer-events-none absolute bottom-2 left-2 rounded-md bg-brand-950/75 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm', badgeClassName)}>
          Representative image
        </span>
      </>
    );
  }
  return <div role="img" aria-label="No photo available for this listing" className={cn('bg-gradient-to-br from-brand-800 to-brand-950', className)} />;
}
