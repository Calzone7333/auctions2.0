import { useSeo } from './useSeo';

/** Title-only SEO for simple pages. Prefer useSeo() to also give the page its own description. */
export function useDocumentTitle(title, description) {
  useSeo({ title, description });
}
