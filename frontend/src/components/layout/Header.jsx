import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, matchPath, useLocation } from 'react-router-dom';
import { Menu, X, ChevronDown, User, LogOut, Phone, Mail } from 'lucide-react';
import { useDismiss } from '@/hooks/useDismiss';
import { NAV, PATHS, SITE, UTILITY_LINKS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/utils/format';
import Button from '@/components/ui/Button';
import ThemeToggle from '@/components/ui/ThemeToggle';
import Logo from './Logo';

const topCls = (active) => cn(
  'relative inline-flex items-center gap-1 rounded-lg px-3 py-2 text-[0.92rem] font-medium transition-colors',
  'after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:origin-left after:rounded-full after:bg-accent-400 after:transition-transform after:duration-300',
  active ? 'text-brand-950 after:scale-x-100' : 'text-slate-600 after:scale-x-0 hover:text-brand-950',
);
const pathOf = (to) => to.split(/[?#]/)[0];
const isActive = (pathname, item) => !!item.to && !!matchPath({ path: pathOf(item.to), end: !!item.end || item.to === '/' }, pathname);
const groupActive = (pathname, item) => isActive(pathname, item) || (item.links ?? []).some((l) => isActive(pathname, l));
/** A dropdown entry is current when its path matches and, if it names a #section, that section too. */
const linkActive = (loc, to) => {
  const section = to.includes('#') ? `#${to.split('#')[1]}` : '';
  return loc.pathname === pathOf(to) && (!section || loc.hash === section);
};
/** Drops entries meant for the other audience ('guest' = signed out, 'member' = signed in). */
const forAudience = (item, signedIn) => (item.links
  ? { ...item, links: item.links.filter((l) => !l.audience || (l.audience === 'member') === signedIn) }
  : item);

// Shared spacing for both dropdowns (desktop) so Property and Machinery & Vehicles look identical.
const menuItemCls = (active) => cn(
  'group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors',
  active ? 'bg-brand-50 text-brand-950' : 'text-slate-700 hover:bg-surface-2 hover:text-brand-950',
);

/** Desktop dropdown: the label links to the hub page (all listings + filters); hover, focus or the chevron opens a compact category list. */
function MegaMenu({ item, loc }) {
  const { pathname } = loc;
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const timer = useRef(null);
  const id = `nav-${item.label.toLowerCase().replace(/[^a-z]+/g, '-')}`;

  const close = useCallback(() => setOpen(false), []);
  const focusTrigger = useCallback(() => ref.current?.querySelector('button')?.focus(), []);
  useDismiss(ref, open, close, { onEscape: focusTrigger });
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const enter = () => { clearTimeout(timer.current); setOpen(true); };
  const leave = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 120); };

  const onKeyDown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    setOpen(true);
    const all = [...(ref.current?.querySelectorAll('[role=menu] a') ?? [])];
    const i = all.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % all.length : (i - 1 + all.length) % all.length;
    requestAnimationFrame(() => (all[next] ?? all[0])?.focus());
  };

  return (
    <div ref={ref} className="relative" onMouseEnter={enter} onMouseLeave={leave} onKeyDown={onKeyDown}>
      <div className="flex items-center">
        <NavLink to={item.to} className={topCls(groupActive(pathname, item))}>{item.label}</NavLink>
        <button type="button" className="-ml-2 grid size-7 place-items-center rounded-md text-slate-500 hover:text-brand-950"
          aria-label={`${item.label} menu`} aria-expanded={open} aria-haspopup="menu" aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <ChevronDown className={cn('size-4 transition-transform duration-300', open && 'rotate-180')} />
        </button>
      </div>
      <div
        className={cn(
          'absolute top-full z-50 pt-2 transition-[opacity,transform,visibility] duration-200 ease-out',
          'left-0',
          open ? 'visible translate-y-0 opacity-100' : 'invisible -translate-y-1 opacity-0',
        )}
      >
        <ul id={id} role="menu" aria-label={item.label}
          className="min-w-[13.5rem] max-w-[calc(100vw-2rem)] space-y-px rounded-xl border border-line bg-surface p-1.5 shadow-card-hover">
          {item.links.map((l) => (
            <li key={l.label} role="none">
              <NavLink to={l.to} role="menuitem" onClick={() => setOpen(false)} className={menuItemCls(linkActive(loc, l.to))}>
                {l.icon && <l.icon className="size-4 shrink-0 text-slate-400 transition-colors group-hover:text-accent-600" aria-hidden />}
                <span className="whitespace-nowrap">{l.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MobileGroup({ item, loc }) {
  const active = groupActive(loc.pathname, item);
  const [open, setOpen] = useState(active);
  return (
    <div className="border-b border-line py-1">
      <div className="flex items-center justify-between">
        <NavLink to={item.to} className="flex items-center gap-2 py-2.5 text-base font-medium text-brand-950">
          {item.label}
        </NavLink>
        <button type="button" className="grid size-10 place-items-center rounded-lg text-slate-500" aria-label={`${item.label} menu`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronDown className={cn('size-5 transition-transform duration-300', open && 'rotate-180')} />
        </button>
      </div>
      <div className={cn('grid transition-[grid-template-rows] duration-300 ease-out', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <div className="overflow-hidden">
          <div className="grid grid-cols-2 gap-x-3 pb-2">
            {item.links.map((l) => (
              <NavLink key={l.label} to={l.to} tabIndex={open ? undefined : -1}
                className={cn('flex items-center gap-2 py-1.5 text-sm', linkActive(loc, l.to) ? 'font-medium text-brand-950' : 'text-slate-600 hover:text-brand-950')}>
                {l.icon && <l.icon className="size-4 shrink-0 text-slate-400" aria-hidden />}{l.label}
              </NavLink>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Header() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { isAuthenticated, user, logout } = useAuth();
  const loc = useLocation();
  const { pathname } = loc;
  const nav = NAV.map((item) => forAudience(item, isAuthenticated));

  useEffect(() => setOpen(false), [pathname, loc.hash]);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const account = isAuthenticated ? (
    <>
      <Button to={PATHS.dashboard} variant="outline" size="sm" icon={User}>{user?.fullName?.split(' ')[0] || 'My account'}</Button>
      <Button type="button" variant="ghost" size="sm" icon={LogOut} onClick={logout} aria-label="Log out">Log out</Button>
    </>
  ) : (
    <>
      <Button to={PATHS.login} variant="ghost" size="sm">Log in</Button>
      <Button to={PATHS.register} variant="primary" size="sm">Register</Button>
    </>
  );

  return (
    <header className={cn('sticky top-0 z-50 border-b bg-surface/85 backdrop-blur-md transition-[box-shadow,border-color] duration-300 supports-[backdrop-filter]:bg-surface/75',
      scrolled ? 'border-line shadow-[0_6px_24px_-12px_rgb(15_35_66/0.18)]' : 'border-transparent')}>
      {/* Utility row (desktop) */}
      {/* <div className="hidden border-b border-line/70 lg:block">
        <div className="container-page flex h-9 items-center justify-between text-xs text-slate-500">
          <p>Bank auction listings from banks and lenders across Tamil Nadu</p>
          <div className="flex items-center gap-5">
            {SITE.phone && <a href={`tel:${SITE.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 hover:text-brand-950"><Phone className="size-3.5" />{SITE.phone}</a>}
            {SITE.email && <a href={`mailto:${SITE.email}`} className="inline-flex items-center gap-1.5 hover:text-brand-950"><Mail className="size-3.5" />{SITE.email}</a>}
            <nav aria-label="Help" className="flex items-center gap-4">
              {UTILITY_LINKS.map((l) => <NavLink key={l.to} to={l.to} className={({ isActive: a }) => cn('transition-colors hover:text-brand-950', a && 'text-brand-950')}>{l.label}</NavLink>)}
            </nav>
          </div>
        </div>
      </div> */}

      <div className="container-page flex h-16 items-center justify-between gap-4 lg:h-[4.5rem]">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {nav.map((item) => (item.links
            ? <MegaMenu key={item.label} item={item} loc={loc} />
            : <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive: a }) => topCls(a)}>{item.label}</NavLink>))}
        </nav>
        <div className="hidden items-center gap-2 lg:flex">
          <ThemeToggle />
          {account}
        </div>
        <div className="flex items-center gap-1 lg:hidden">
          <ThemeToggle />
          <button type="button" className="grid size-10 place-items-center rounded-lg text-brand-950" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((o) => !o)}>
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
      </div>

      {open && (
        <div id="mobile-nav" className="max-h-[calc(100dvh-4rem)] animate-fade-in overflow-y-auto border-t border-line bg-surface lg:hidden">
          <nav aria-label="Mobile" className="container-page flex flex-col py-3">
            {nav.map((item) => (item.links
              ? <MobileGroup key={item.label} item={item} loc={loc} />
              : <NavLink key={item.to} to={item.to} end={item.end} className="flex items-center justify-between border-b border-line py-3 text-base font-medium text-brand-950">
                {item.label}
              </NavLink>))}
            <div className="flex flex-wrap gap-x-5 gap-y-2 py-4 text-sm text-slate-600">
              {UTILITY_LINKS.map((l) => <NavLink key={l.to} to={l.to}>{l.label}</NavLink>)}
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-line pt-4">{account}</div>
          </nav>
        </div>
      )}
    </header>
  );
}
