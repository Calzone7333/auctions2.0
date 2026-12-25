/**
 * Site identity. Business contact details are shown ONLY when they are configured (frontend/.env):
 *   VITE_SUPPORT_EMAIL, VITE_SUPPORT_PHONE, VITE_BUSINESS_ADDRESS
 * Nothing here is invented: when a value isn't set, the page simply doesn't show that contact channel.
 */
const env = import.meta.env;
const opt = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const SITE = {
  name: 'AuctionHub',
  tagline: 'Bank property e-auctions, made simple',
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
  vehicles: '/auctions/vehicles',
  categories: '/categories',
  banks: '/banks',
  locations: '/locations',
  property: (id = ':id') => `/properties/${id}`,
  howItWorks: '/how-it-works',
  guide: '/buyers-guide',
  faq: '/faq',
  about: '/about',
  contact: '/contact',
  membership: '/membership',
  login: '/login',
  register: '/register',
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

/** Header navigation. Items with `children` render as dropdowns (desktop) and expandable groups (mobile). */
export const NAV = [
  { label: 'Home', to: PATHS.home, end: true },
  {
    label: 'Auctions',
    children: [
      { label: 'All auctions', to: PATHS.auctions, description: 'Search every listing', end: true },
      { label: 'Upcoming auctions', to: PATHS.upcoming, description: 'Auction dates still ahead' },
      { label: 'Past auctions', to: PATHS.results, description: 'Listings whose date has passed' },
      { label: 'Vehicles & machinery', to: PATHS.vehicles, description: 'Cars, plant and equipment' },
    ],
  },
  {
    label: 'Browse',
    children: [
      { label: 'Property categories', to: PATHS.categories, description: 'Flats, houses, land, commercial…' },
      { label: 'Banks', to: PATHS.banks, description: 'Listings by bank' },
      { label: 'Locations', to: PATHS.locations, description: 'Listings by city' },
    ],
  },
  { label: 'How it works', to: PATHS.howItWorks },
  { label: 'FAQ', to: PATHS.faq },
  {
    label: 'Learn',
    children: [
      { label: "Buyer's guide", to: PATHS.guide, description: 'Checks before you bid' },
      { label: 'Membership plans', to: PATHS.membership, description: 'Free and premium access' },
    ],
  },
  { label: 'About', to: PATHS.about },
  { label: 'Contact', to: PATHS.contact },
];

export const FOOTER_LINKS = [
  {
    title: 'Auctions',
    links: [
      { label: 'All auctions', to: PATHS.auctions },
      { label: 'Upcoming auctions', to: PATHS.upcoming },
      { label: 'Past auctions', to: PATHS.results },
      { label: 'Vehicles & machinery', to: PATHS.vehicles },
    ],
  },
  {
    title: 'Browse',
    links: [
      { label: 'Property categories', to: PATHS.categories },
      { label: 'Banks', to: PATHS.banks },
      { label: 'Locations', to: PATHS.locations },
      { label: 'Membership plans', to: PATHS.membership },
    ],
  },
  {
    title: 'Help',
    links: [
      { label: 'How it works', to: PATHS.howItWorks },
      { label: "Buyer's guide", to: PATHS.guide },
      { label: 'FAQ', to: PATHS.faq },
      { label: 'About us', to: PATHS.about },
      { label: 'Contact us', to: PATHS.contact },
    ],
  },
  {
    title: 'Account',
    links: [
      { label: 'Log in', to: PATHS.login },
      { label: 'Register', to: PATHS.register },
      { label: 'My dashboard', to: PATHS.dashboard },
      { label: 'Saved properties', to: PATHS.saved },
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
