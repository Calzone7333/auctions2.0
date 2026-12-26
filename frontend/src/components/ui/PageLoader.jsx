import BrandMark from '@/components/brand/BrandMark';

/** Route-level loading state: the brand mark with a soft pulse, announced to screen readers. */
export default function PageLoader({ label = 'Loading…' }) {
  return (
    <div role="status" className="grid min-h-[50vh] place-items-center">
      <div className="flex flex-col items-center gap-3">
        <BrandMark className="size-12 animate-pulse" />
        <span className="text-sm text-slate-500">{label}</span>
      </div>
    </div>
  );
}
