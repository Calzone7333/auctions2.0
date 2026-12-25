import { Home, Building2, Store, Map, Trees, Factory, Truck, Package } from 'lucide-react';

// Display metadata (icons) for the categories the API derives from `auctions.property_type`.
// Slugs must match CATEGORY_RULES in backend/src/utils/auctionMapper.js. Counts come from /api/auctions/stats.
export const CATEGORIES = [
  { slug: 'houses', name: 'Houses & Villas', icon: Home },
  { slug: 'apartments', name: 'Apartments & Flats', icon: Building2 },
  { slug: 'commercial', name: 'Commercial Spaces', icon: Store },
  { slug: 'land', name: 'Land & Plots', icon: Map },
  { slug: 'agricultural', name: 'Agricultural Land', icon: Trees },
  { slug: 'industrial', name: 'Industrial & Warehousing', icon: Factory },
  { slug: 'vehicles', name: 'Vehicles & Machinery', icon: Truck },
];
/** Listings whose property type matches no category. Offered as a filter, not a homepage tile. */
export const OTHER_CATEGORY = { slug: 'other', name: 'Other', icon: Package };
export const ALL_CATEGORIES = [...CATEGORIES, OTHER_CATEGORY];

/** Reserve-price bands. value = "min-max" in rupees (either side may be empty). */
export const BUDGETS = [
  { value: '', label: 'Any budget' },
  { value: '0-2500000', label: 'Under ₹25 L' },
  { value: '2500000-5000000', label: '₹25 L – ₹50 L' },
  { value: '5000000-10000000', label: '₹50 L – ₹1 Cr' },
  { value: '10000000-50000000', label: '₹1 Cr – ₹5 Cr' },
  { value: '50000000-', label: 'Above ₹5 Cr' },
];

/** "2500000-5000000" → { minPrice: '2500000', maxPrice: '5000000' } */
export function budgetToRange(value) {
  const [min = '', max = ''] = String(value ?? '').split('-');
  return { minPrice: /^\d+$/.test(min) ? min : '', maxPrice: /^\d+$/.test(max) ? max : '' };
}
/** Inverse of budgetToRange; '' if the range isn't one of the bands. */
export function rangeToBudget(minPrice, maxPrice) {
  const v = `${minPrice ?? ''}-${maxPrice ?? ''}`;
  return BUDGETS.some((b) => b.value === v) ? v : '';
}

export const STATUS_TABS = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'live', label: 'Live now' },
  { value: 'past', label: 'Past' },
  { value: 'tbc', label: 'Date TBC' },
  { value: 'all', label: 'All' },
];

export const SORT_OPTIONS = [
  { value: '', label: 'Recommended' },
  { value: 'date_asc', label: 'Auction date: soonest' },
  { value: 'date_desc', label: 'Auction date: latest' },
  { value: 'price_asc', label: 'Reserve price: low to high' },
  { value: 'price_desc', label: 'Reserve price: high to low' },
  { value: 'newest', label: 'Newly listed' },
];
