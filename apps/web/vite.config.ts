import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Tailwind v4 is a Vite plugin with a CSS-first theme: there is deliberately no
 * `tailwind.config.js` and no PostCSS config. The design tokens live in
 * `src/index.css` under `@theme`.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
  },
  optimizeDeps: {
    // MapLibre v6 resolves its worker relative to its own module. Pre-bundling
    // rewrites that path into `.vite/deps`, where the worker does not exist, so
    // the tile worker never starts. Upstream recommends excluding it.
    exclude: ['maplibre-gl'],
  },
});
