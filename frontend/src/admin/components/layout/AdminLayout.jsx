import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Spinner from '@/components/ui/Spinner';
import BrandMark from '@/components/brand/BrandMark';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeIndianRupee, Bell, ChartColumn, ChevronDown, CreditCard, Crown, ExternalLink, FlaskConical, Gavel, Images, Landmark, LayoutDashboard, LogOut, Menu, Newspaper, Settings, Shapes,
  ShieldCheck, UserRound, Users, X,
} from 'lucide-react';
import { useDismiss } from '@/hooks/useDismiss';
import { cn } from '@/utils/format';
import { ADMIN_NAV, ADMIN_PATHS } from '../../config';
import { logoutIntent, useAdminSession, useDevPreview, useWriteAccess } from '../../context/AdminSessionContext';
import { adminAuthService } from '../../services/adminService';
import { AdminRoleBadge } from '../badges';
import { DevPreviewBanner } from '../preview';
import { SITE } from '@/config/site';

const ICONS = { BadgeIndianRupee, LayoutDashboard, Gavel, Images, Landmark, Shapes, Users, Crown, CreditCard, Newspaper, ChartColumn, Bell, ShieldCheck, UserRound, Settings };

/** Signs out (the server ends every session of this admin and clears the cookie) and returns to the admin login. */
export function useAdminLogout() {
  const navigate = useNavigate();
  return useCallback(async () => {
    logoutIntent.current = true;
    try {
      await adminAuthService.logout();
    } finally {
      navigate(ADMIN_PATHS.login, { replace: true, state: { reason: 'loggedOut' } });
    }
  }, [navigate]);
}

/**
 * The admin panel shell: its own sidebar, top bar, profile menu and content area. Shares nothing with the
 * public site's header and footer. Below lg the sidebar becomes a drawer opened from the top bar.
 */
export default function AdminLayout() {
  const [drawer, setDrawer] = useState(false);
  const { pathname } = useLocation();
  const mainRef = useRef(null);
  const menuRef = useRef(null);
  const drawerRef = useRef(null);
  const firstRender = useRef(true);
  const devPreview = useDevPreview();

  // New page: close the drawer, start at the top, and move focus to the content so keyboard and
  // screen-reader users land on the new page (not on the first render, which keeps normal page-load focus).
  useEffect(() => {
    setDrawer(false);
    if (firstRender.current) { firstRender.current = false; return; }
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  // Drawer: Escape closes, Tab stays inside, page scroll is locked; focus goes in on open and back to the menu button on close.
  useEffect(() => {
    if (!drawer) return undefined;
    const opener = menuRef.current;
    drawerRef.current?.querySelector('button, a[href]')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { setDrawer(false); return; }
      if (e.key !== 'Tab' || !drawerRef.current) return;
      const f = [...drawerRef.current.querySelectorAll('a[href], button:not([disabled])')];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      if (opener?.isConnected && !drawerRef.current?.isConnected) opener.focus();
    };
  }, [drawer]);

  return (
    <div className="min-h-screen bg-canvas">
      <a href="#admin-main" className="sr-only z-[90] rounded-md bg-white px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">
        <AdminSidebar />
      </aside>

      {/* Mobile / tablet drawer */}
      {drawer && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div className="absolute inset-0 bg-brand-950/60 backdrop-blur-sm" onClick={() => setDrawer(false)} aria-hidden />
          <aside ref={drawerRef} id="admin-drawer" role="dialog" aria-modal="true" aria-label="Admin navigation" className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-card-hover">
            <AdminSidebar onClose={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        {import.meta.env.DEV && devPreview && <DevPreviewBanner />}
        <AdminHeader onMenu={() => setDrawer(true)} drawerOpen={drawer} menuRef={menuRef} />
        <main ref={mainRef} id="admin-main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8">
          {/* Keyed by path: each page fades in once (no motion when the user prefers reduced motion). */}
          <div key={pathname} className="transition-opacity duration-200 ease-out motion-reduce:transition-none starting:opacity-0">
            <Suspense fallback={<div className="py-20"><Spinner /></div>}><Outlet /></Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

export function AdminSidebar({ onClose }) {
  const session = useAdminSession();
  const canEdit = useWriteAccess().canWrite;
  const logout = useAdminLogout();
  const devPreview = useDevPreview();
  const can = (p) => !p || session?.permissions?.includes(p);
  return (
    <div className="flex h-full flex-col bg-brand-950 text-white">
      <div className="flex h-16 items-center justify-between gap-2 border-b border-white/10 px-5">
        <Link to={ADMIN_PATHS.dashboard} className="flex items-center gap-2 font-semibold">
          <BrandMark className="size-8 ring-1 ring-white/10 rounded-[9px]" />
          <span className="tracking-tight">{SITE.name} <span className="text-accent-300">Admin</span></span>
        </Link>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close navigation" className="rounded-md p-1.5 text-white/70 hover:bg-white/10 hover:text-white"><X className="size-5" /></button>
        )}
      </div>
      <nav aria-label="Admin" className="flex-1 overflow-y-auto px-3 py-4">
        {ADMIN_NAV.map((group) => {
          const items = group.items.filter((i) => can(i.permission));
          if (!items.length) return null;
          return (
            <div key={group.label} className="mb-5">
              <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-white/40 uppercase">{group.label}</p>
              <ul className="space-y-0.5">
                {items.map(({ to, label, icon }) => {
                  const Icon = ICONS[icon];
                  return (
                    <li key={to}>
                      <NavLink to={to} className={({ isActive }) => cn(
                        'relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-accent-300',
                        isActive ? 'bg-white/10 text-white before:absolute before:inset-y-1.5 before:left-0 before:w-1 before:rounded-full before:bg-accent-400' : 'text-white/70 hover:bg-white/5 hover:text-white',
                      )}>
                        <Icon className="size-4 shrink-0" />{label}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-4 text-xs text-white/50">
        <p className="flex items-center gap-1.5"><ShieldCheck className="size-3.5 text-accent-300" />{canEdit ? 'Editing enabled · no delete' : 'Read-only mode'}</p>
        {import.meta.env.DEV && devPreview && <p className="mt-1 flex items-center gap-1.5 text-accent-300"><FlaskConical className="size-3.5" />Development preview: no sign-in</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          <Link to="/" className="inline-flex items-center gap-1 text-white/70 hover:text-white">Public site <ExternalLink className="size-3" /></Link>
          {!devPreview && <button type="button" onClick={logout} className="inline-flex items-center gap-1 rounded text-white/70 hover:text-white"><LogOut className="size-3" />Sign out</button>}
        </div>
      </div>
    </div>
  );
}

export function AdminHeader({ onMenu, drawerOpen, menuRef }) {
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 lg:px-8">
      <button ref={menuRef} type="button" onClick={onMenu} aria-label="Open navigation" aria-expanded={drawerOpen} aria-controls="admin-drawer"
        className="-ml-1 rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden">
        <Menu className="size-5" />
      </button>
      <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-brand-950 lg:hidden"><BrandMark className="size-7" /><span className="truncate">{SITE.name} <span className="text-accent-600">Admin</span></span></p>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <NavLink to={ADMIN_PATHS.notifications} aria-label="Notifications" title="Notifications"
          className={({ isActive }) => cn('rounded-lg p-2 text-slate-600 hover:bg-slate-100', isActive && 'bg-slate-100 text-brand-900')}>
          <Bell className="size-5" />
        </NavLink>
        <ProfileMenu />
      </div>
    </header>
  );
}

function ProfileMenu() {
  const session = useAdminSession();
  const user = session?.admin;
  const logout = useAdminLogout();
  const devPreview = useDevPreview();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const btn = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  const refocus = useCallback(() => btn.current?.focus(), []);
  useDismiss(ref, open, close, { onEscape: refocus });
  const initials = (user?.fullName || user?.email || 'A').split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div ref={ref} className="relative">
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        className="flex items-center gap-2 rounded-lg py-1.5 pr-2 pl-1.5 hover:bg-slate-100">
        <span className="grid size-8 place-items-center rounded-full bg-brand-900 text-xs font-semibold text-white">{initials}</span>
        <span className="hidden text-left sm:block">
          <span className="block max-w-40 truncate text-sm font-medium text-brand-950">{user?.fullName || 'Administrator'}</span>
          <span className="block text-xs text-slate-500">{import.meta.env.DEV && devPreview ? 'No sign-in' : 'Administrator'}</span>
        </span>
        <ChevronDown className="size-4 text-slate-400" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-60 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-card-hover">
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="truncate text-sm font-medium text-brand-950">{user?.fullName || 'Administrator'}</p>
            {user?.email && <p className="truncate text-xs text-slate-500">{user.email}</p>}
            {import.meta.env.DEV && devPreview ? <p className="mt-1 text-xs text-slate-500">Read-only preview on this computer. Not an admin account.</p>
              : user?.role && <div className="mt-1.5"><AdminRoleBadge role={user.role} /></div>}
          </div>
          <MenuLink to={ADMIN_PATHS.profile} icon={UserRound} onClick={close}>Profile</MenuLink>
          <MenuLink to={ADMIN_PATHS.settings} icon={Settings} onClick={close}>Settings</MenuLink>
          <MenuLink to="/" icon={ExternalLink} onClick={close}>Public site</MenuLink>
          {!devPreview && (
            <button type="button" role="menuitem" onClick={() => { close(); logout(); }}
              className="flex w-full items-center gap-2.5 border-t border-slate-100 px-4 py-2.5 text-sm text-danger-600 hover:bg-danger-50">
              <LogOut className="size-4" />Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const MenuLink = ({ to, icon: Icon, children, onClick }) => (
  <Link role="menuitem" to={to} onClick={onClick} className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
    <Icon className="size-4 text-slate-400" />{children}
  </Link>
);
