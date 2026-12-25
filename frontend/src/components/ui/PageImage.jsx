import { useState } from 'react';
import { PAGE_IMAGES } from '@/data/images';
import { cn } from '@/utils/format';

/** A page's own illustration photo (public/assets/images/pages). Hidden entirely if it can't load. */
export default function PageImage({ name, className, sizes = '(min-width:1024px) 50vw, 100vw', eager = false }) {
  const [failed, setFailed] = useState(false);
  const img = PAGE_IMAGES[name];
  if (!img || failed) return null;
  return (
    <img src={img.src} srcSet={img.srcSet} sizes={sizes} width={img.width} height={img.height} alt={img.alt}
      loading={eager ? 'eager' : 'lazy'} decoding="async" fetchPriority={eager ? 'high' : undefined}
      onError={() => setFailed(true)} className={cn('object-cover', className)} />
  );
}
