import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** New page → top. A link with #section (e.g. /pricing#plans) → that section, once it has rendered. */
export default function ScrollToTop() {
  const { pathname, hash } = useLocation();
  // Block bodies: the effect must return nothing but its cleanup. Newer browsers return a Promise
  // from scrollTo(), which React would otherwise treat as a cleanup function.
  useEffect(() => {
    if (!hash) { window.scrollTo(0, 0); return undefined; }
    let tries = 0;
    let raf = 0;
    const find = () => {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) { el.scrollIntoView({ block: 'start' }); return; }
      if (++tries < 30) raf = requestAnimationFrame(find); // the section may render a few frames later
    };
    find();
    return () => cancelAnimationFrame(raf);
  }, [pathname, hash]);
  return null;
}
