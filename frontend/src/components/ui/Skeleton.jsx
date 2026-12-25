import { cn } from '@/utils/format';

export default function Skeleton({ className }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-slate-200', className)} />;
}
