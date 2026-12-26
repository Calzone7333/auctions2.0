import { useEffect, useRef } from 'react';

let enabled = false;
/** Turns on reveal styling once, only when the browser can observe scrolling (never hides content otherwise). */
function enableReveal() {
  if (enabled || typeof window === 'undefined' || !('IntersectionObserver' in window)) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  document.documentElement.classList.add('js-reveal');
  enabled = true;
  return true;
}

/**
 * Fades and lifts its content into view the first time it scrolls into the viewport.
 * `stagger` (0, 1, 2…) delays items in a row slightly. Content is fully visible without JS,
 * without IntersectionObserver, and with prefers-reduced-motion.
 */
export default function Reveal({ as: Tag = 'div', stagger = 0, className, style, children, ...props }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (!enableReveal() && !enabled) { el.setAttribute('data-visible', ''); return undefined; }
    // Already on screen when mounted (e.g. content that arrives after a later fetch): show it without
    // waiting for an observer callback, so it can never be left invisible.
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) {
      requestAnimationFrame(() => el.setAttribute('data-visible', ''));
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.setAttribute('data-visible', ''); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref} data-reveal="" className={className} style={{ ...style, '--stagger': Math.min(stagger, 8) }} {...props}>
      {children}
    </Tag>
  );
}
