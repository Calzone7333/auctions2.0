import { useCallback, useEffect, useRef, useState } from 'react';
import { useDismiss } from '@/hooks/useDismiss';
import { NavLink, matchPath, useLocation } from 'react-router-dom';
import { Menu, X, ChevronDown, User, LogOut } from 'lucide-react';
import { NAV, PATHS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/utils/format';
import Button from '@/components/ui/Button';
import Logo from './Logo';

const topCls = (active) => cn('inline-flex items-center gap-1 rounded-md px-3 py-2 text-sm font-medium transition-colors', active ? 'text-accent-300' : 'text-white/80 hover:text-white');
const isActive = (pathname, item) => !!matchPath({ path: item.to, end: !!item.end }, pathname);
const groupActive = (pathname, group) => group.children.some((c) => isActive(pathname, c));

/** Desktop dropdown: opens on click or hover; Escape and outside clicks close it; arrow keys move between links. */
function Dropdown({ group, pathname }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const id = `nav-${group.label.toLowerCase()}`;

  const close = useCallback(() => setOpen(false), []);
  const focusTrigger = useCallback(() => ref.current?.querySelector('button')?.focus(), []);
  useDismiss(ref, open, close, { onEscape: focusTrigger });
  useEffect(() => setOpen(false), [pathname]);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') return; // handled by useDismiss
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    setOpen(true);
    const links = [...(ref.current?.querySelectorAll('[role=menu] a') ?? [])];
    const i = links.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % links.length : (i - 1 + links.length) % links.length;
    requestAnimationFrame(() => (links[next] ?? ref.current?.querySelector('[role=menu] a'))?.focus());
  };

  return (
    <div ref={ref} className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onKeyDown={onKeyDown}>
      <button type="button" className={topCls(groupActive(pathname, group))} aria-expanded={open} aria-haspopup="menu" aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {group.label}<ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-50 pt-2">
          <div id={id} role="menu" aria-label={group.label} className="w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-card-hover">
            {group.children.map((c) => (
              <NavLink key={c.to} to={c.to} end={c.end} role="menuitem" onClick={() => setOpen(false)}
                className={({ isActive: a }) => cn('block rounded-lg px-3 py-2.5 transition-colors', a ? 'bg-brand-50' : 'hover:bg-slate-50')}>
                {({ isActive: a }) => (
                  <>
                    <span className={cn('block text-sm font-medium', a ? 'text-brand-700' : 'text-brand-950')}>{c.label}</span>
                    {c.description && <span className="block text-xs text-slate-500">{c.description}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MobileGroup({ group, pathname }) {
  const active = groupActive(pathname, group);
  const [open, setOpen] = useState(active);
  return (
    <div>
      <button type="button" className={cn(topCls(active), 'w-full justify-between')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {group.label}<ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="mb-1 ml-3 flex flex-col border-l border-white/15 pl-2">
          {group.children.map((c) => (
            <NavLink key={c.to} to={c.to} end={c.end} className={({ isActive: a }) => topCls(a)}>{c.label}</NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Header() {
  const [open, setOpen] = useState(false);
  const { isAuthenticated, user, logout } = useAuth();
  const { pathname } = useLocation();

  useEffect(() => setOpen(false), [pathname]);

  const account = isAuthenticated ? (
    <>
      <Button to={PATHS.dashboard} variant="light" size="sm" icon={User}>{user?.fullName?.split(' ')[0] || 'My account'}</Button>
      <Button type="button" variant="light" size="sm" icon={LogOut} onClick={logout} aria-label="Log out">Log out</Button>
    </>
  ) : (
    <>
      <Button to={PATHS.login} variant="light" size="sm">Log in</Button>
      <Button to={PATHS.register} variant="accent" size="sm">Register</Button>
    </>
  );

  return (
    <header className="sticky top-0 z-50 bg-brand-900 shadow-sm">
      <div className="container-page flex h-16 items-center justify-between gap-4 xl:h-18">
        <Logo light />
        <nav aria-label="Main" className="hidden items-center gap-0.5 xl:flex">
          {NAV.map((item) => (item.children
            ? <Dropdown key={item.label} group={item} pathname={pathname} />
            : <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive: a }) => topCls(a)}>{item.label}</NavLink>))}
        </nav>
        <div className="hidden items-center gap-2 xl:flex">{account}</div>
        <button type="button" className="rounded-md p-2 text-white xl:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((o) => !o)}>
          {open ? <X className="size-6" /> : <Menu className="size-6" />}
        </button>
      </div>

      {open && (
        <div id="mobile-nav" className="max-h-[calc(100vh-4rem)] overflow-y-auto border-t border-white/10 bg-brand-950 xl:hidden">
          <nav aria-label="Mobile" className="container-page flex flex-col py-3">
            {NAV.map((item) => (item.children
              ? <MobileGroup key={item.label} group={item} pathname={pathname} />
              : <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive: a }) => topCls(a)}>{item.label}</NavLink>))}
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-4">{account}</div>
          </nav>
        </div>
      )}
    </header>
  );
}
