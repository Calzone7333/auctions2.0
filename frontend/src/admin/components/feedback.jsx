import { Link, useLocation } from 'react-router-dom';
import { Clock, Lock, RefreshCw, ShieldAlert, ShieldOff } from 'lucide-react';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/utils/format';
import { ADMIN_PATHS } from '../config';
import { SITE } from '@/config/site';

/** Page title, breadcrumbs (Admin › …) and actions on the right. Sets the browser tab title too. */
export function PageHeader({ title, description, crumbs = [], actions }) {
  useDocumentTitle(`${title} · Admin`);
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <Breadcrumbs tone="light" home={false} className="mb-2" items={[{ label: 'Admin', to: ADMIN_PATHS.dashboard }, ...crumbs, { label: title }]} />
        <h1 className="text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A card section with a title row. */
export function Panel({ title, description, actions, children, className, bodyClassName }) {
  return (
    <section className={cn('rounded-card border border-slate-200/80 bg-white shadow-card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            {title && <h2 className="text-base">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={cn('p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

/** A feature that is built but switched off (503 *_UNAVAILABLE): says so plainly, never shows invented data. */
export function Unavailable({ title, children, icon: Icon = Clock }) {
  return (
    <div role="status" className="flex flex-col items-center rounded-card border border-dashed border-warning-600/40 bg-warning-50/50 px-6 py-12 text-center">
      <Icon className="size-10 text-warning-600/70" />
      <h3 className="mt-4 text-base">{title}</h3>
      <div className="mt-1 max-w-xl text-sm text-slate-600">{children}</div>
    </div>
  );
}

export function AccessDenied({ onSignOut }) {
  useDocumentTitle('Access denied · Admin');
  return (
    <FullPageMessage icon={ShieldOff} title="Access denied">
      <p>This account doesn&apos;t have administrator access. The admin panel is only for {SITE.name} administrators.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button to="/" variant="outline">Go to {SITE.name}</Button>
        {onSignOut && <Button onClick={onSignOut}>Sign in with another account</Button>}
      </div>
    </FullPageMessage>
  );
}

export function FullPageMessage({ icon: Icon = ShieldAlert, title, children }) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-card border border-slate-200 bg-white p-8 text-center shadow-card">
        <span className="mx-auto grid size-12 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon className="size-6" /></span>
        <h1 className="mt-4 text-xl">{title}</h1>
        <div className="mt-2 text-sm text-slate-600">{children}</div>
      </div>
    </main>
  );
}

/**
 * Error from an admin API call, explained for staff. 503 codes for features waiting on approval get their own
 * wording; everything else falls back to the shared ErrorState (network, 429, 5xx).
 */
export function AdminError({ error, onRetry }) {
  if (!error) return null;
  if (error.status === 403) {
    return <ErrorState error={error} title="You don't have access to this" description="The server refused this request for your account." />;
  }
  if (error.code === 'ADMIN_USERS_UNAVAILABLE') {
    return <Unavailable icon={Lock} title="User directory not enabled">{error.message}</Unavailable>;
  }
  if (error.code === 'ADMIN_UNAVAILABLE' || error.code === 'AUTH_UNAVAILABLE') {
    return <Unavailable title="Not enabled yet">{error.message}</Unavailable>;
  }
  if (error.status === 404) return <ErrorState error={error} title="Not found" description="This record doesn't exist, or its id is wrong." />;
  if (error.status === 503 && error.code === 'DATABASE_UNAVAILABLE') {
    return <ErrorState error={error} onRetry={onRetry} title="Database unavailable" description={`The ${SITE.name} database isn't responding. Try again shortly.`} />;
  }
  return <ErrorState error={error} onRetry={onRetry} />;
}

/** `iconOnly` (opt-in): a square icon button named and titled "Refresh" (tooltip on hover); every other page keeps the label. */
export function RefreshButton({ onClick, loading, iconOnly = false }) {
  if (iconOnly) {
    return <Button variant="outline" size="sm" icon={RefreshCw} onClick={onClick} loading={loading} aria-label="Refresh" title="Refresh" className="w-9 px-0!" />;
  }
  return <Button variant="outline" size="sm" icon={RefreshCw} onClick={onClick} loading={loading}>Refresh</Button>;
}

/** Grey blocks in the shape of the page while it loads. */
export function LoadingBlock({ rows = 3, className }) {
  return (
    <div className={cn('space-y-3', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  );
}

/** Label/value list for detail pages. Empty values show an em dash, never a guess. */
export function DetailList({ items }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.filter(Boolean).map(({ label, value, wide }) => (
        <div key={label} className={wide ? 'sm:col-span-2' : undefined}>
          <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</dt>
          <dd className="mt-1 text-sm break-words text-slate-900">{value === null || value === undefined || value === '' ? '—' : value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Link from a list to a record that remembers the list's URL (search, filters, sort, page), so "Back" and the
 * breadcrumb return to exactly that view. The remembered path lives only in router state.
 */
export function RecordLink({ to, children, ...props }) {
  const { pathname, search } = useLocation();
  return <Link to={to} state={{ from: pathname + search }} {...props}>{children}</Link>;
}

/** Where "Back" should go: the list the admin came from (same section only), else the section's list. */
export function useBackTo(fallback) {
  const from = useLocation().state?.from;
  return typeof from === 'string' && (from === fallback || from.startsWith(`${fallback}?`)) ? from : fallback;
}

export function BackLink({ to, children }) {
  const target = useBackTo(to);
  return <Link to={target} className="mb-4 inline-flex items-center gap-1 rounded text-sm font-medium text-brand-700 hover:text-brand-900">← {children}</Link>;
}
