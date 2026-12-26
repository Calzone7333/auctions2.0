import { cn } from '@/utils/format';

/**
 * Loading placeholder. Rendered as a block-level <span> so it is valid HTML inside
 * text elements too (<p>, <dd>, <span>), where a <div> would be invalid nesting.
 */
export default function Skeleton({ className }) {
  return <span aria-hidden className={cn('block animate-pulse rounded-md bg-slate-200', className)} />;
}
