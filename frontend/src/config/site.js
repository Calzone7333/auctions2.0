/**
 * Site identity. Business contact details are shown ONLY when they are configured (frontend/.env):
 *   VITE_SUPPORT_EMAIL, VITE_SUPPORT_PHONE, VITE_BUSINESS_ADDRESS
 * Nothing here is invented: when a value isn't set, the page simply doesn't show that contact channel.
 */
import { ASSET_GROUPS, PROPERTY_CATEGORIES } from './taxonomy';

const env = import.meta.env;
const opt = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const SITE = {
  name: 'Madras Auction',
  tagline: 'Bank auction properties, vehicles, machinery and gold across Tamil Nadu',
  /** Public origin used for canonical URLs and Open Graph. Set VITE_SITE_URL if it differs. */
  url: (opt(env.VITE_SITE_URL) ?? 'https://madrasauction.com').replace(/\/+$/, ''),
  email: opt(env.VITE_SUPPORT_EMAIL),
  phone: opt(env.VITE_SUPPORT_PHONE),
  address: opt(env.VITE_BUSINESS_ADDRESS),
};

export const PATHS = {
  home: '/',
  auctions: '/auctions',
  upcoming: '/auctions/upcoming',
  results: '/auctions/past',
  legacyResults: '/auctions/results',
  /** Old URL of the vehicles page; redirects to the Machinery & Vehicles hub. */
  vehicles: '/auctions/vehicles',
  /** Property detail page (all asset types). Also used by the admin panel. */
  property: (id = ':id') => `/properties/${id}`,
  propertyHub: '/property',
  propertyCategory: (slug = ':category') => `/property/${slug}`,
  machineryVehicles: '/machinery-vehicles',
  assetGroup: (slug = ':group') => `/machinery-vehicles/${slug}`,
  gold: '/gold',
  pricing: '/pricing',
  /** Checkout for one plan (id = the plan's slug from GET /api/pricing). Guests sign in from here and come back. */
  checkout: (planId = ':planId') => `/checkout/${planId}`,
  /** After a payment: ?order=<order id>. The status shown always comes from the backend. */
  paymentResult: '/payment/result',
  categories: '/categories',
  banks: '/banks',
  locations: '/locations',
  howItWorks: '/how-it-works',
  guide: '/buyers-guide',
  faq: '/faq',
  about: '/about',
  contact: '/contact',
  /** Old URL of the plans page; redirects to Pricing. */
  membership: '/membership',
  login: '/login',
  register: '/register',
  verifyEmail: '/verify-email',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  dashboard: '/dashboard',
  profile: '/dashboard/profile',
  kyc: '/dashboard/kyc',
  saved: '/dashboard/saved',
  bids: '/dashboard/bids',
  notifications: '/dashboard/notifications',
  settings: '/dashboard/settings',
};

/**
 * Header navigation, built from the category configuration (config/taxonomy.js).
 * Items with `links` render as compact dropdowns on desktop and expandable groups on mobile.
 */
export const NAV = [
  { label: 'Home', to: PATHS.home, end: true },
  // Dropdowns list category names only; finer filters (city, bank, status, vehicle type…) live on the listing pages.
  {
    label: 'Property',
    to: PATHS.propertyHub,
    links: PROPERTY_CATEGORIES.map((c) => ({ label: c.name, to: PATHS.propertyCategory(c.slug), icon: c.icon })),
  },
  {
    label: 'Machinery & Vehicles',
    to: PATHS.machineryVehicles,
    links: ASSET_GROUPS.map((g) => ({ label: g.name, to: PATHS.assetGroup(g.slug), icon: g.icon })),
  },
  { label: 'Gold', to: PATHS.gold },
  // Pricing: a plain top-level item, styled like Gold. Plans and amounts live only on the Pricing page (from the backend).
  { label: 'Pricing', to: PATHS.pricing },
];

/** Secondary links (header utility row and mobile menu). */
export const UTILITY_LINKS = [
  { label: 'How it works', to: PATHS.howItWorks },
  { label: "Buyer's guide", to: PATHS.guide },
  { label: 'FAQ', to: PATHS.faq },
  { label: 'About', to: PATHS.about },
  { label: 'Contact', to: PATHS.contact },
];

export const FOOTER_LINKS = [
  {
    title: 'Property',
    links: [
      ...PROPERTY_CATEGORIES.filter((c) => c.slug !== 'other').map((c) => ({ label: c.name, to: PATHS.propertyCategory(c.slug) })),
      { label: 'All auctions', to: PATHS.auctions },
    ],
  },
  {
    title: 'Assets',
    links: [
      { label: 'Vehicles', to: PATHS.assetGroup('vehicles') },
      { label: 'Machinery', to: PATHS.assetGroup('machinery') },
      { label: 'Gold auctions', to: PATHS.gold },
      { label: 'Upcoming auctions', to: PATHS.upcoming },
      { label: 'Past auctions', to: PATHS.results },
    ],
  },
  {
    title: 'Help',
    links: [
      { label: 'How it works', to: PATHS.howItWorks },
      { label: "Buyer's guide", to: PATHS.guide },
      { label: 'FAQ', to: PATHS.faq },
      { label: 'Pricing', to: PATHS.pricing },
      { label: 'Contact us', to: PATHS.contact },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About us', to: PATHS.about },
      { label: 'Banks', to: PATHS.banks },
      { label: 'Locations', to: PATHS.locations },
      { label: 'Log in', to: PATHS.login },
      { label: 'Register', to: PATHS.register },
    ],
  },
];

export const DASHBOARD_LINKS = [
  { label: 'Overview', to: PATHS.dashboard, end: true, icon: 'LayoutDashboard' },
  { label: 'My profile', to: PATHS.profile, icon: 'UserRound' },
  { label: 'Identity verification', to: PATHS.kyc, icon: 'BadgeCheck' },
  { label: 'Saved properties', to: PATHS.saved, icon: 'Heart' },
  { label: 'Bid history', to: PATHS.bids, icon: 'Gavel' },
  { label: 'Notifications', to: PATHS.notifications, icon: 'Bell' },
  { label: 'Account settings', to: PATHS.settings, icon: 'Settings' },
];
