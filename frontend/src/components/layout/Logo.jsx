import { Link } from 'react-router-dom';
import { Gavel } from 'lucide-react';
import { SITE } from '@/config/site';
import { cn } from '@/utils/format';

export default function Logo({ light, className }) {
  return (
    <Link to="/" className={cn('flex items-center gap-2 font-semibold', light ? 'text-white' : 'text-brand-950', className)}>
      <span className="grid size-9 place-items-center rounded-lg bg-accent-400 text-brand-950"><Gavel className="size-5" /></span>
      <span className="text-lg tracking-tight">{SITE.name}</span>
    </Link>
  );
}
