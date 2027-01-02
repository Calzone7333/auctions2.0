import { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route } from 'react-router-dom';
import { Lock, SearchX } from 'lucide-react';
import { Button, EmptyState, Spinner } from '@/components/ui';
import AdminRoute from './components/AdminRoute';
import { ADMIN_PATHS } from './config';
import { PageHeader } from './components/feedback';
import PermissionGuard from './components/PermissionGuard';

// Each admin page is its own chunk, and none of it is loaded by public-site visitors.
const AdminLayout = lazy(() => import('./components/layout/AdminLayout'));
const AdminLogin = lazy(() => import('./pages/AdminLogin'));
const AdminSetup = lazy(() => import('./pages/AdminSetup'));
const AdminChangePassword = lazy(() => import('./pages/AdminChangePassword'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Auctions = lazy(() => import('./pages/Auctions'));
const AuctionDetails = lazy(() => import('./pages/AuctionDetails'));
const AuctionForm = lazy(() => import('./pages/AuctionForm'));
const Media = lazy(() => import('./pages/Media'));
const Subscriptions = lazy(() => import('./pages/Subscriptions'));
const Payments = lazy(() => import('./pages/Payments'));
const PricingPlans = lazy(() => import('./pages/PricingPlans'));
const Blogs = lazy(() => import('./pages/Blogs'));
const BlogForm = lazy(() => import('./pages/BlogForm'));
const AdminAccounts = lazy(() => import('./pages/AdminAccounts'));
const Users = lazy(() => import('./pages/Users'));
const UserDetails = lazy(() => import('./pages/UserDetails'));
const Banks = lazy(() => import('./pages/Banks'));
const BankDetails = lazy(() => import('./pages/BankDetails'));
const Categories = lazy(() => import('./pages/Categories'));
const Reports = lazy(() => import('./pages/Reports'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Profile = lazy(() => import('./pages/Profile'));
const Settings = lazy(() => import('./pages/Settings'));

const FullSpinner = () => <div className="grid min-h-screen place-items-center bg-slate-50"><Spinner /></div>;

function AdminShell() {
  return <Suspense fallback={<FullSpinner />}><Outlet /></Suspense>;
}

/** Shown to ADMIN and VIEWER on Super Admin pages. The server answers 403 SUPER_ADMIN_REQUIRED to them as well. */
export function SuperAdminOnly() {
  return (
    <>
      <PageHeader title="Admin management" />
      <EmptyState icon={Lock} title="Super Admin only" description="Only a Super Admin can see and manage admin accounts."
        action={<Button to={ADMIN_PATHS.dashboard}>Go to dashboard</Button>} />
    </>
  );
}

export function AdminNotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState icon={SearchX} title="This admin page doesn't exist" description="Check the address, or go back to the dashboard."
        action={<Button to={ADMIN_PATHS.dashboard}>Go to dashboard</Button>} />
    </>
  );
}

/**
 * /admin/* route tree, mounted by routes/AppRoutes.jsx beside (not inside) the public site's layout.
 * Everything except /admin/login, /admin/setup (first Super Admin, private link) and /admin/change-password (which check the session themselves) sits behind AdminRoute.
 */
export const adminRoutes = (
  <Route path="admin" element={<AdminShell />}>
    <Route index element={<Navigate to={ADMIN_PATHS.dashboard} replace />} />
    <Route path="login" element={<AdminLogin />} />
    <Route path="setup" element={<AdminSetup />} />
    <Route path="change-password" element={<AdminChangePassword />} />
    <Route element={<AdminRoute />}>
      <Route element={<AdminLayout />}>
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="auctions" element={<Auctions />} />
        <Route path="auctions/new" element={<AuctionForm />} />
        <Route path="auctions/:id" element={<AuctionDetails />} />
        <Route path="auctions/:id/edit" element={<AuctionForm />} />
        <Route path="media" element={<Media />} />
        <Route path="subscriptions" element={<Subscriptions />} />
        <Route path="payments" element={<Payments />} />
        <Route path="pricing" element={<PricingPlans />} />
        <Route path="blogs" element={<Blogs />} />
        <Route path="blogs/new" element={<BlogForm />} />
        <Route path="blogs/:id/edit" element={<BlogForm />} />
        {/* Super Admin only: without admins:read this shows "not available"; the server refuses the data anyway. */}
        <Route path="admin-management" element={<PermissionGuard permission="admins:read" fallback={<SuperAdminOnly />}><AdminAccounts /></PermissionGuard>} />
        <Route path="admins" element={<Navigate to={ADMIN_PATHS.admins} replace />} />
        {/* Insights are the Reports page (the dashboard shows the headline figures). */}
        <Route path="insights" element={<Navigate to={ADMIN_PATHS.reports} replace />} />
        <Route path="users" element={<Users />} />
        <Route path="users/:id" element={<UserDetails />} />
        <Route path="banks" element={<Banks />} />
        <Route path="banks/:bank" element={<BankDetails />} />
        <Route path="categories" element={<Categories />} />
        <Route path="reports" element={<Reports />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="profile" element={<Profile />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<AdminNotFound />} />
      </Route>
    </Route>
  </Route>
);
