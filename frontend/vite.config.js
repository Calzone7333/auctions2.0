import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // In development, /api calls go to the Express backend. No credentials live in the frontend.
    proxy: { '/api': { target: 'http://localhost:5000', changeOrigin: true } },
  },
  // Component tests (Vitest + jsdom). The plain-JS tests in tests/*.test.js run with node --test.
  test: {
    // Run through `npm test` / `npm run test:components` (scripts/vitest.mjs fixes the Windows drive-letter case).
    environment: 'jsdom',
    include: ['tests/components/**/*.test.jsx'],
    setupFiles: ['tests/components/setup.js'],
    restoreMocks: true,
    globals: true,
  },
});
