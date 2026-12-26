import {
  Building2, Store, Factory, Map, Trees, Package, Car, Bike, Truck, Bus, Cog, Construction, Tractor, Wrench,
  Gem, Home, LayoutGrid,
} from 'lucide-react';

/**
 * Auction categories: the one place that defines how listings are grouped in navigation, pages,
 * filters and cards. Pages and components read from here; nothing else hard-codes category lists.
 *
 * `api` is the value sent as the `category` filter to GET /api/auctions. Each must be a slug or group
 * defined in backend/src/utils/auctionMapper.js (CATEGORY_RULES / CATEGORY_GROUPS); the backend derives
 * them from the bank's own `property_type` text. "Residential" combines flats and independent
 * houses/villas, so there are no separate House or Villa categories.
 *
 * Sub-types (vehicles, machinery) narrow a category with a keyword search (`q`) because the data has no
 * finer field. They are shown with live counts and an honest empty state when nothing matches.
 */

/** @typedef {{ slug: string, name: string, short?: string, api: string, icon: any, description: string, seo: { title: string, description: string } }} Category */

export const PROPERTY_CATEGORIES = [
  {
    slug: 'residential', name: 'Residential', api: 'residential', icon: Home,
    description: 'Flats, apartments, independent houses and villas.',
    seo: { title: 'Residential bank auction properties in Chennai & Tamil Nadu', description: 'Bank auction flats, apartments, independent houses and villas in Chennai and across Tamil Nadu, with reserve price, EMD and auction dates.' },
  },
  {
    slug: 'commercial', name: 'Commercial', api: 'commercial', icon: Store,
    description: 'Shops, offices, showrooms, commercial buildings and complexes.',
    seo: { title: 'Commercial property auctions in Chennai & Tamil Nadu', description: 'Bank auctions of shops, offices, showrooms and commercial buildings in Tamil Nadu, with reserve prices, EMD details and auction dates.' },
  },
  {
    slug: 'industrial', name: 'Industrial', api: 'industrial', icon: Factory,
    description: 'Factories, industrial sheds, godowns and warehouses.',
    seo: { title: 'Industrial property auctions – factories, sheds & warehouses', description: 'Bank auction factories, industrial sheds, godowns and warehouses in Tamil Nadu. Check reserve price, EMD and auction date.' },
  },
  {
    slug: 'land', name: 'Land & Plots', api: 'land', icon: Map,
    description: 'Residential and commercial plots and vacant land.',
    seo: { title: 'Land & plot auctions in Chennai & Tamil Nadu', description: 'Bank auction plots and vacant land in Chennai and Tamil Nadu, with reserve prices, EMD amounts and auction dates.' },
  },
  {
    slug: 'agricultural', name: 'Agricultural Land', short: 'Agricultural', api: 'agricultural', icon: Trees,
    description: 'Farm and agricultural land.',
    seo: { title: 'Agricultural land auctions in Tamil Nadu', description: 'Bank auctions of agricultural and farm land in Tamil Nadu, with reserve prices and auction dates.' },
  },
  {
    slug: 'other', name: 'Other Properties & Assets', short: 'Other', api: 'other', icon: Package,
    description: 'Listings whose type doesn\'t fit the groups above, such as going concerns or movable items.',
    seo: { title: 'Other bank auction assets', description: 'Other bank auction listings, such as going concerns and movable assets, with reserve price and auction date where available.' },
  },
];

export const VEHICLE_TYPES = [
  { slug: 'cars', name: 'Cars', q: 'car', icon: Car },
  { slug: 'two-wheelers', name: 'Two Wheelers', q: 'wheeler', icon: Bike },
  { slug: 'commercial-vehicles', name: 'Commercial Vehicles', q: 'commercial', icon: Truck },
  { slug: 'trucks', name: 'Trucks', q: 'truck', icon: Truck },
  { slug: 'buses', name: 'Buses', q: 'bus', icon: Bus },
  { slug: 'all-vehicles', name: 'All Vehicles', q: '', icon: Car },
];

export const MACHINERY_TYPES = [
  { slug: 'industrial-machinery', name: 'Industrial Machinery', q: 'industr', icon: Cog },
  { slug: 'construction-equipment', name: 'Construction Equipment', q: 'excavator', icon: Construction },
  { slug: 'agricultural-machinery', name: 'Agricultural Machinery', q: 'tractor', icon: Tractor },
  { slug: 'manufacturing-equipment', name: 'Manufacturing Equipment', q: 'plant', icon: Factory },
  { slug: 'all-machinery', name: 'All Machinery', q: '', icon: Wrench },
];

/** Machinery & Vehicles hub: two API categories, each with keyword sub-types. */
export const ASSET_GROUPS = [
  {
    slug: 'vehicles', name: 'Vehicles', api: 'vehicles', icon: Car, types: VEHICLE_TYPES,
    description: 'Cars and other vehicles repossessed and auctioned by banks and lenders.',
    seo: { title: 'Vehicle auctions – cars, trucks & commercial vehicles', description: 'Bank and lender vehicle auctions in Tamil Nadu: cars, commercial vehicles and more, with reserve price and auction date.' },
  },
  {
    slug: 'machinery', name: 'Machinery', api: 'machinery', icon: Cog, types: MACHINERY_TYPES,
    description: 'Plant and machinery, industrial and construction equipment from bank auctions.',
    seo: { title: 'Machinery auctions – plant, industrial & construction equipment', description: 'Bank auctions of plant and machinery, industrial and construction equipment in Tamil Nadu, with reserve prices and auction dates.' },
  },
];

export const GOLD_CATEGORY = {
  slug: 'gold', name: 'Gold & Jewellery', api: 'gold', icon: Gem,
  description: 'Gold ornaments and jewellery put up for auction by banks and lenders.',
  seo: { title: 'Gold auctions – bank gold & jewellery auctions', description: 'Bank gold and jewellery auctions listed on Madras Auction, with auction dates, bank details and notices where available.' },
};

/** Top-level hubs (main navigation order after Home). */
export const HUBS = [
  { slug: 'property', name: 'Property', api: 'property', icon: Building2 },
  { slug: 'machinery-vehicles', name: 'Machinery & Vehicles', api: 'machinery-vehicles', icon: Truck },
  { slug: 'gold', name: 'Gold', api: 'gold', icon: Gem },
];

/** Options for the "Category" filter on the all-auctions page (top-level groups only). */
export const FILTER_CATEGORIES = [
  ...PROPERTY_CATEGORIES.filter((c) => c.slug !== 'other').map(({ api, name }) => ({ value: api, label: name })),
  { value: 'vehicles', label: 'Vehicles' },
  { value: 'machinery', label: 'Machinery' },
  { value: 'gold', label: 'Gold & Jewellery' },
  { value: 'other', label: 'Other' },
];

/**
 * Residential subtypes accepted by GET /api/auctions?subtype=a,b (backend RESIDENTIAL_SUBTYPES, derived from the
 * free-text property_type). Labels here are the fallback while /api/auctions/filters loads.
 */
export const RESIDENTIAL_SUBTYPES = [
  { value: 'apartment', label: 'Flat' },
  { value: 'independent-house', label: 'Independent House' },
  { value: 'duplex', label: 'Duplex House' },
];
/** "duplex, apartment,foo" → "apartment,duplex" (known values only, in a fixed order); '' when none. */
export const normalizeSubtypes = (raw) => {
  const want = new Set(String(raw ?? '').split(',').map((s) => s.trim()));
  return RESIDENTIAL_SUBTYPES.filter((t) => want.has(t.value)).map((t) => t.value).join(',');
};

/** Backend category slug (card/detail `category.slug`) → display group, so cards never say "House" or "Villa". */
const SLUG_TO_GROUP = {
  apartments: 'Residential', houses: 'Residential', commercial: 'Commercial', industrial: 'Industrial',
  land: 'Land & Plots', agricultural: 'Agricultural Land', vehicles: 'Vehicles', machinery: 'Machinery',
  gold: 'Gold & Jewellery', other: 'Other',
};
export const displayCategory = (category) => {
  const slug = typeof category === 'string' ? category : category?.slug;
  return SLUG_TO_GROUP[slug] ?? (typeof category === 'string' ? null : category?.name ?? null);
};

/** Counts for a group from /api/auctions/stats categories ([{ value, count, upcoming }]). */
const GROUP_SLUGS = {
  residential: ['apartments', 'houses'],
  property: ['apartments', 'houses', 'commercial', 'industrial', 'land', 'agricultural'],
  'machinery-vehicles': ['vehicles', 'machinery'],
};
export function countFor(api, statsCategories = []) {
  const slugs = GROUP_SLUGS[api] ?? [api];
  return statsCategories.filter((c) => slugs.includes(c.value)).reduce(
    (t, c) => ({ count: t.count + (c.count ?? 0), upcoming: t.upcoming + (c.upcoming ?? 0) }),
    { count: 0, upcoming: 0 },
  );
}

export const findPropertyCategory = (slug) => PROPERTY_CATEGORIES.find((c) => c.slug === slug);
export const findAssetGroup = (slug) => ASSET_GROUPS.find((g) => g.slug === slug);
export const ALL_ICON = LayoutGrid;

/** Breadcrumb trail (without Home) for a listing's backend category slug: hub → group. */
const SLUG_TO_PROPERTY = { apartments: 'residential', houses: 'residential', commercial: 'commercial', industrial: 'industrial', land: 'land', agricultural: 'agricultural', other: 'other' };
export function crumbsForCategory(slug, paths) {
  if (slug === 'gold') return [{ label: 'Gold', to: paths.gold }];
  const asset = findAssetGroup(slug);
  if (asset) return [{ label: 'Machinery & Vehicles', to: paths.machineryVehicles }, { label: asset.name, to: paths.assetGroup(asset.slug) }];
  const p = findPropertyCategory(SLUG_TO_PROPERTY[slug] ?? 'other');
  return [{ label: 'Property', to: paths.propertyHub }, { label: p.name, to: paths.propertyCategory(p.slug) }];
}
