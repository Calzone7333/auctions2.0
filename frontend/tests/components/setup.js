// Runs before each component test file. With `globals: true`, Testing Library unmounts after every test itself.
// jsdom has no layout engine; the Modal uses requestAnimationFrame to move focus.
globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
window.scrollTo = () => {};
