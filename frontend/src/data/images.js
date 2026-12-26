// Site imagery from public/assets/images/manifest.json (AI-generated for Madras Auction, owned by the project).
// Fallback images are ONLY for listings without a usable database photo, and are always labelled "Representative image".

const page = (name, alt) => ({
  alt,
  src: `/assets/images/pages/${name}-1600.webp`,
  srcSet: `/assets/images/pages/${name}-800.webp 800w, /assets/images/pages/${name}-1600.webp 1600w`,
  width: 1600,
  height: 900,
});

export const PAGE_IMAGES = {
  'home-hero': page('home-hero', 'City skyline at dusk with modern apartment towers and a bank building under a navy sky'),
  about: page('about', 'Bright modern meeting room with navy chairs and property documents on the table'),
  contact: page('contact', 'Reception desk with a desk phone and a gold lamp in front of a navy wall'),
  'how-it-works': page('how-it-works', 'Property sale notice, house key, magnifying glass and floor plan on a navy desk'),
  faq: page('faq', 'Quiet reading corner with a navy armchair, shelves of binders and a gold lamp'),
  'buyers-guide': page('buyers-guide', 'Inspection checklist, hard hat, measuring tape and house key on a desk by a window'),
  membership: page('membership', 'Gold card and gold pen on a navy leather surface'),
};

const fb = (name, alt) => ({
  alt,
  src: `/assets/images/fallback/${name}-960.webp`,
  srcSet: `/assets/images/fallback/${name}-480.webp 480w, /assets/images/fallback/${name}-960.webp 960w`,
  width: 960,
  height: 600,
});

const FALLBACKS = {
  apartments: [fb('apartments-1', 'Representative image of an apartment building'), fb('apartments-2', 'Representative image of an apartment interior')],
  houses: [fb('houses-1', 'Representative image of an independent house'), fb('houses-2', 'Representative image of a villa')],
  land: [fb('land', 'Representative image of a vacant residential plot')],
  commercial: [fb('commercial', 'Representative image of a commercial building')],
  industrial: [fb('industrial', 'Representative image of an industrial warehouse')],
  vehicles: [fb('vehicles', 'Representative image of vehicles and machinery')],
  machinery: [fb('vehicles', 'Representative image of vehicles and machinery')],
  // No representative photo fits gold: the brand panel is shown instead (PropertyImage).
  gold: [],
  agricultural: [fb('agricultural', 'Representative image of agricultural land')],
  other: [fb('generic', 'Representative image of a bank auction property')],
};

/** Deterministic representative image for a category: list[id % n], so neighbouring cards differ. null = none suits. */
export function fallbackImage(categorySlug, id) {
  const list = FALLBACKS[categorySlug] ?? FALLBACKS.other;
  if (!list.length) return null;
  const n = Math.abs(Number.parseInt(id, 10) || 0);
  return list[n % list.length];
}

export const CARD_SIZES = '(min-width:1024px) 33vw, (min-width:640px) 50vw, 100vw';
