import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, UserRound, BadgeCheck, Heart, Gavel, Bell, Settings, LogOut } from 'lucide-react';
import { DASHBOARD_LINKS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/utils/format';
import PageHero from './PageHero';

const ICONS = { LayoutDashboard, UserRound, BadgeCheck, Heart, Gavel, Bell, Settings };

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const current = DASHBOARD_LINKS.find((l) => (l.end ? pathname === l.to : pathname.startsWith(l.to)));
  const crumbs = current && !current.end
    ? [{ label: 'My dashboard', to: DASHBOARD_LINKS[0].to }, { label: current.label }]
    : [{ label: 'My dashboard' }];

  return (
    <>
      <PageHero title={user?.fullName ? `Welcome, ${user.fullName.split(' ')[0]}` : 'My dashboard'} description={user?.email} crumbs={crumbs} compact />
      <div className="container-page grid gap-8 py-10 lg:grid-cols-[250px_1fr]">
        <aside>
          <nav aria-label="Dashboard" className="flex gap-1 overflow-x-auto pb-2 lg:flex-col lg:pb-0">
            {DASHBOARD_LINKS.map(({ to, label, icon, end }) => {
              const Icon = ICONS[icon];
              return (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => cn('flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium', isActive ? 'bg-brand-900 text-white' : 'text-slate-600 hover:bg-surface')}>
                  <Icon className="size-4" />{label}
                </NavLink>
              );
            })}
            <button type="button" onClick={logout} className="flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-surface lg:mt-4 lg:border-t lg:border-slate-200 lg:pt-4">
              <LogOut className="size-4" />Log out
            </button>
          </nav>
        </aside>
        <section className="min-w-0"><Outlet /></section>
      </div>
    </>
  );
}
