import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '@/utils/format';

const variants = {
  primary: 'bg-brand-900 text-white shadow-sm hover:bg-brand-800 active:bg-brand-950 dark:bg-brand-500 dark:hover:bg-brand-400',
  accent: 'bg-accent-400 text-brand-950 shadow-sm hover:bg-accent-300 active:bg-accent-500 dark:text-[#0a1a31]',
  outline: 'border border-line bg-surface text-brand-950 hover:border-brand-300 hover:bg-brand-50',
  ghost: 'text-brand-950 hover:bg-brand-50',
  light: 'bg-white/10 text-white ring-1 ring-white/25 hover:bg-white/20',
  danger: 'bg-danger-600 text-white hover:bg-danger-600/90 active:bg-danger-600',
};
const sizes = {
  sm: 'h-9 px-3 text-sm',
  md: 'h-11 px-5 text-sm',
  lg: 'h-12 px-6 text-base',
};

export default function Button({ to, href, variant = 'primary', size = 'md', loading, className, children, icon: Icon, ...props }) {
  const cls = cn(
    'group/btn inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-200 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60',
    variants[variant], sizes[size], className,
  );
  const content = (
    <>
      {loading ? <Loader2 className="size-4 animate-spin" /> : Icon && <Icon className="size-4" />}
      {children}
    </>
  );
  if (to) return <Link to={to} className={cls} {...props}>{content}</Link>;
  if (href) return <a href={href} className={cls} {...props}>{content}</a>;
  return <button className={cls} disabled={loading || props.disabled} {...props}>{content}</button>;
}
