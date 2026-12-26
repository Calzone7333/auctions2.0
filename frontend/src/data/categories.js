// Listing filter options. Category groups live in config/taxonomy.js.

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
