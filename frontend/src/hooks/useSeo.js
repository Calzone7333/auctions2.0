import { useEffect } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';

// Pages are sometimes rendered without a router (unit tests); fall back to window.location there.
// The branch is fixed for a component's lifetime, so the hook order never changes.
const usePathname = () => (useInRouterContext() ? useLocation().pathname : typeof window !== 'undefined' ? window.location.pathname : '/');
import { SITE } from '@/config/site';

export const DEFAULT_TITLE = 'Madras Auction – Bank Auction Properties in Chennai & Tamil Nadu';
export const DEFAULT_DESCRIPTION = 'Find bank auction properties in Chennai and across Tamil Nadu: residential, commercial and industrial property, land, vehicles, machinery and gold, with reserve price, EMD and auction dates.';
const DEFAULT_IMAGE = '/brand/icon.svg';

function setMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!content) { el?.remove(); return; }
  if (!el) { el = document.createElement('meta'); el.setAttribute(attr, key); document.head.appendChild(el); }
  el.setAttribute('content', content);
}
function setCanonical(href) {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!el) { el = document.createElement('link'); el.setAttribute('rel', 'canonical'); document.head.appendChild(el); }
  el.setAttribute('href', href);
}
function setJsonLd(data) {
  const id = 'page-jsonld';
  let el = document.getElementById(id);
  if (!data) { el?.remove(); return; }
  if (!el) { el = document.createElement('script'); el.type = 'application/ld+json'; el.id = id; document.head.appendChild(el); }
  el.textContent = JSON.stringify(data);
}

/**
 * Per-page SEO: <title>, meta description, canonical URL, Open Graph / Twitter tags and optional JSON-LD.
 * title: page title without the brand (the brand is appended); omit on the home page.
 * path: canonical path; defaults to the current path without query string.
 * noindex: for pages that shouldn't appear in search (account pages, errors).
 */
export function useSeo({ title, description, path, image, type = 'website', jsonLd, noindex } = {}) {
  const pathname = usePathname();
  const canonicalPath = path ?? pathname;
  // Account, sign-in and error pages are never useful in search results.
  const hidden = noindex || /^\/(dashboard|login|register|forgot-password|reset-password)(\/|$)/.test(pathname);
  const fullTitle = title ? `${title} | ${SITE.name}` : DEFAULT_TITLE;
  const desc = description ?? DEFAULT_DESCRIPTION;
  const ld = jsonLd ? JSON.stringify(jsonLd) : '';
  useEffect(() => {
    const url = `${SITE.url}${canonicalPath === '/' ? '/' : canonicalPath.replace(/\/+$/, '')}`;
    const img = image ? (/^https?:/.test(image) ? image : `${SITE.url}${image}`) : `${SITE.url}${DEFAULT_IMAGE}`;
    document.title = fullTitle;
    setMeta('name', 'description', desc);
    setMeta('name', 'robots', hidden ? 'noindex, nofollow' : 'index, follow');
    setCanonical(url);
    setMeta('property', 'og:site_name', SITE.name);
    setMeta('property', 'og:title', fullTitle);
    setMeta('property', 'og:description', desc);
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:type', type);
    setMeta('property', 'og:image', img);
    setMeta('property', 'og:locale', 'en_IN');
    setMeta('name', 'twitter:card', 'summary_large_image');
    setMeta('name', 'twitter:title', fullTitle);
    setMeta('name', 'twitter:description', desc);
    setJsonLd(ld ? JSON.parse(ld) : null);
  }, [fullTitle, desc, canonicalPath, image, type, ld, hidden]);
}
