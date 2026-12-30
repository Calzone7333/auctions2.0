// Runs before each component test file. With `globals: true`, Testing Library unmounts after every test itself.
import { configure } from '@testing-library/react';

// findBy*/waitFor wait up to 1 s by default. Many tests render the whole app (session restore, route guards, lazy pages)
// before the text appears: ~100 ms alone, but past 1 s when the full suite runs files in parallel on a busy machine
// (seen: admin.test.jsx "no results → empty state", 102 ms alone, failed at 1088 ms in a full run). A longer wait
// changes no assertion: text that never appears still fails.
configure({ asyncUtilTimeout: 5000 });
// jsdom has no layout engine; the Modal uses requestAnimationFrame to move focus.
globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
window.scrollTo = () => {};
