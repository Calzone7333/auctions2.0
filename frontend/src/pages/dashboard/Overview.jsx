import { Link } from 'react-router-dom';
import { Heart, UserRound, BadgeCheck, Bell, Settings, Gavel, ArrowRight, Crown } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { meService } from '@/services/authService';
import { formatCount, formatDate } from '@/utils/format';
import { Button, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import PaymentHistory from '@/components/pricing/PaymentHistory';
import AuctionGrid from '@/components/auction/AuctionGrid';

const QUICK = [
  { to: PATHS.profile, icon: UserRound, title: 'My profile', text: 'Name and mobile number' },
  { to: PATHS.saved, icon: Heart, title: 'Saved properties', text: 'Your shortlist' },
  { to: PATHS.notifications, icon: Bell, title: 'Notifications', text: 'Upcoming dates for saved properties' },
  { to: PATHS.kyc, icon: BadgeCheck, title: 'Identity verification', text: 'KYC status' },
  { to: PATHS.bids, icon: Gavel, title: 'Bid history', text: 'Where your bids are recorded' },
  { to: PATHS.settings, icon: Settings, title: 'Account settings', text: 'Password and devices' },
];

export default function Overview() {
  useDocumentTitle('Dashboard');
  const { user } = useAuth();
  const saved = useAsync(() => meService.saved({ page: 1, limit: 3 }), []);
  const total = saved.data?.meta?.total;
  const premium = user?.accountType === 'PREMIUM';

  return (
    <div className="space-y-8">
      <div className="grid gap-5 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-xs text-slate-500">Saved properties</p>
          <div className="mt-1 text-2xl font-semibold text-brand-950">{saved.loading ? <Skeleton className="h-8 w-12" /> : saved.error ? '—' : formatCount(total ?? 0)}</div>
        </Card>
        <Card className="p-5">
          <p className="text-xs text-slate-500">Plan</p>
          <p className="mt-1 flex items-center gap-2 text-2xl font-semibold text-brand-950">{premium && <Crown className="size-5 text-accent-500" />}{premium ? 'Premium' : 'Free'}</p>
          {premium && user?.planExpiry && <p className="text-xs text-slate-500">Valid until {formatDate(user.planExpiry)}</p>}
        </Card>
        <Card className="p-5">
          <p className="text-xs text-slate-500">Member since</p>
          <p className="mt-1 text-2xl font-semibold text-brand-950">{user?.memberSince ? formatDate(user.memberSince) : '—'}</p>
        </Card>
      </div>

      <section>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg">Recently saved</h2>
          {total > 0 && <Link to={PATHS.saved} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">See all {formatCount(total)}<ArrowRight className="size-4" /></Link>}
        </div>
        {saved.error ? <ErrorState error={saved.error} onRetry={saved.reload} /> : (
          <AuctionGrid auctions={saved.data?.data} loading={saved.loading} skeletons={3}
            empty={<EmptyState icon={Heart} title="No saved properties yet" description="Tap the heart on any listing to keep it here." action={<Button to={PATHS.upcoming}>Browse upcoming auctions</Button>} />} />
        )}
      </section>

      <PaymentHistory />

      <section>
        <h2 className="mb-4 text-lg">Your account</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {QUICK.map(({ to, icon: Icon, title, text }) => (
            <Link key={to} to={to} className="flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card hover:shadow-card-hover">
              <span className="grid size-10 place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon className="size-5" /></span>
              <span><span className="block font-medium text-brand-950">{title}</span><span className="text-sm text-slate-500">{text}</span></span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
