import { lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import MainLayout from '@/components/layout/MainLayout';
import AuthLayout from '@/components/layout/AuthLayout';
import DashboardLayout from '@/components/layout/DashboardLayout';
import ProtectedRoute from './ProtectedRoute';
import { adminRoutes } from '@/admin/routes';

// Route-level code splitting: each page is its own chunk.
const Home = lazy(() => import('@/pages/Home'));
const Auctions = lazy(() => import('@/pages/Auctions'));
const UpcomingAuctions = lazy(() => import('@/pages/UpcomingAuctions'));
const AuctionResults = lazy(() => import('@/pages/AuctionResults'));
const PropertyDetails = lazy(() => import('@/pages/PropertyDetails'));
const Categories = lazy(() => import('@/pages/Categories'));
const Banks = lazy(() => import('@/pages/Banks'));
const Locations = lazy(() => import('@/pages/Locations'));
const HowItWorks = lazy(() => import('@/pages/HowItWorks'));
const BuyersGuide = lazy(() => import('@/pages/BuyersGuide'));
const Faq = lazy(() => import('@/pages/Faq'));
const About = lazy(() => import('@/pages/About'));
const Contact = lazy(() => import('@/pages/Contact'));
const PropertyHub = lazy(() => import('@/pages/PropertyHub'));
const MachineryVehicles = lazy(() => import('@/pages/MachineryVehicles'));
const Gold = lazy(() => import('@/pages/Gold'));
const Pricing = lazy(() => import('@/pages/Pricing'));
const Checkout = lazy(() => import('@/pages/Checkout'));
const PaymentResult = lazy(() => import('@/pages/PaymentResult'));
const Login = lazy(() => import('@/pages/Login'));
const Register = lazy(() => import('@/pages/Register'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const VerifyEmail = lazy(() => import('@/pages/VerifyEmail'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const Overview = lazy(() => import('@/pages/dashboard/Overview'));
const Profile = lazy(() => import('@/pages/dashboard/Profile'));
const Kyc = lazy(() => import('@/pages/dashboard/Kyc'));
const Saved = lazy(() => import('@/pages/dashboard/Saved'));
const Bids = lazy(() => import('@/pages/dashboard/Bids'));
const Notifications = lazy(() => import('@/pages/dashboard/Notifications'));
const Settings = lazy(() => import('@/pages/dashboard/Settings'));
const NotFound = lazy(() => import('@/pages/NotFound'));

export default function AppRoutes() {
  return (
    <Routes>
      {/* Admin panel: its own layout and guard (src/admin/routes.jsx), outside the public site's layout. */}
      {adminRoutes}
      <Route element={<MainLayout />}>
        <Route index element={<Home />} />
        <Route path="auctions" element={<Auctions />} />
        <Route path="auctions/upcoming" element={<UpcomingAuctions />} />
        <Route path="auctions/past" element={<AuctionResults />} />
        <Route path="auctions/results" element={<Navigate to="/auctions/past" replace />} />
        {/* Old vehicles page → Machinery & Vehicles hub */}
        <Route path="auctions/vehicles" element={<Navigate to="/machinery-vehicles" replace />} />
        <Route path="property" element={<PropertyHub />} />
        <Route path="property/:category" element={<PropertyHub />} />
        <Route path="machinery-vehicles" element={<MachineryVehicles />} />
        <Route path="machinery-vehicles/:group" element={<MachineryVehicles />} />
        <Route path="gold" element={<Gold />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="checkout/:planId" element={<Checkout />} />
        <Route path="payment/result" element={<PaymentResult />} />
        <Route path="properties/:id" element={<PropertyDetails />} />
        <Route path="categories" element={<Categories />} />
        <Route path="banks" element={<Banks />} />
        <Route path="locations" element={<Locations />} />
        <Route path="how-it-works" element={<HowItWorks />} />
        <Route path="buyers-guide" element={<BuyersGuide />} />
        <Route path="faq" element={<Faq />} />
        <Route path="about" element={<About />} />
        <Route path="contact" element={<Contact />} />
        {/* Old plans page → Pricing */}
        <Route path="membership" element={<Navigate to="/pricing" replace />} />

        <Route element={<AuthLayout />}>
          <Route path="login" element={<Login />} />
          <Route path="register" element={<Register />} />
          <Route path="verify-email" element={<VerifyEmail />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route path="dashboard" element={<DashboardLayout />}>
            <Route index element={<Overview />} />
            <Route path="profile" element={<Profile />} />
            <Route path="kyc" element={<Kyc />} />
            <Route path="saved" element={<Saved />} />
            <Route path="bids" element={<Bids />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
