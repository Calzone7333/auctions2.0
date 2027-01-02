/** Admin panel routes and navigation. Kept separate from the public site's config/site.js. */
export const ADMIN_BASE = '/admin';

export const ADMIN_PATHS = {
  login: '/admin/login',
  setup: '/admin/setup',
  changePassword: '/admin/change-password',
  dashboard: '/admin/dashboard',
  auctions: '/admin/auctions',
  auction: (id = ':id') => `/admin/auctions/${id}`,
  auctionNew: '/admin/auctions/new',
  auctionEdit: (id = ':id') => `/admin/auctions/${id}/edit`,
  media: '/admin/media',
  subscriptions: '/admin/subscriptions',
  payments: '/admin/payments',
  pricing: '/admin/pricing',
  blogs: '/admin/blogs',
  blogNew: '/admin/blogs/new',
  blogEdit: (id = ':id') => `/admin/blogs/${id}/edit`,
  /** Admin management: SUPER_ADMIN only (permission admins:read). The old /admin/admins address redirects here. */
  admins: '/admin/admin-management',
  insights: '/admin/insights',
  users: '/admin/users',
  user: (id = ':id') => `/admin/users/${id}`,
  banks: '/admin/banks',
  bank: (name = ':bank') => `/admin/banks/${name === ':bank' ? name : encodeURIComponent(name)}`,
  categories: '/admin/categories',
  reports: '/admin/reports',
  notifications: '/admin/notifications',
  profile: '/admin/profile',
  settings: '/admin/settings',
};

/** Sidebar groups. `permission` hides an item the server hasn't granted (the server still enforces it). */
export const ADMIN_NAV = [
  {
    label: 'Overview',
    items: [{ to: ADMIN_PATHS.dashboard, label: 'Dashboard', icon: 'LayoutDashboard' }],
  },
  {
    label: 'Catalogue',
    items: [
      { to: ADMIN_PATHS.auctions, label: 'Auctions', icon: 'Gavel' },
      { to: ADMIN_PATHS.media, label: 'Images & notices', icon: 'Images' },
      { to: ADMIN_PATHS.banks, label: 'Banks', icon: 'Landmark' },
      { to: ADMIN_PATHS.categories, label: 'Categories', icon: 'Shapes' },
    ],
  },
  {
    label: 'People & billing',
    items: [
      { to: ADMIN_PATHS.users, label: 'Users', icon: 'Users' },
      { to: ADMIN_PATHS.pricing, label: 'Pricing plans', icon: 'BadgeIndianRupee' },
      { to: ADMIN_PATHS.subscriptions, label: 'Subscriptions', icon: 'Crown' },
      { to: ADMIN_PATHS.payments, label: 'Payments', icon: 'CreditCard' },
    ],
  },
  {
    label: 'Content',
    items: [{ to: ADMIN_PATHS.blogs, label: 'Blogs', icon: 'Newspaper' }],
  },
  {
    label: 'Insights',
    items: [
      { to: ADMIN_PATHS.reports, label: 'Reports', icon: 'ChartColumn' },
      { to: ADMIN_PATHS.notifications, label: 'Notifications', icon: 'Bell' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: ADMIN_PATHS.admins, label: 'Admin management', icon: 'ShieldCheck', permission: 'admins:read' },
      { to: ADMIN_PATHS.profile, label: 'Profile', icon: 'UserRound' },
      { to: ADMIN_PATHS.settings, label: 'Settings', icon: 'Settings' },
    ],
  },
];

/** Only same-site /admin/... paths are accepted as a post-login destination (no open redirects). */
export const safeAdminNext = (v) =>
  typeof v === 'string' && /^\/admin\/(?!login|setup|change-password)[^\s\\]*$/.test(v) && !v.startsWith('//') ? v : ADMIN_PATHS.dashboard;

export const PAGE_SIZES = [25, 50, 100];
