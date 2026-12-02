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
    proxy: {
      // Challenge media is addressed as a relative `/api/media/...` path so the
      // deployed app needs no origin. In dev the Worker is on another port, so
      // forward the API rather than teaching the client a second base URL.
      '/api': 'http://127.0.0.1:8787',
    },
  },
  optimizeDeps: {
    // MapLibre v6 resolves its worker relative to its own module. Pre-bundling
    // rewrites that path into `.vite/deps`, where the worker does not exist, so
    // the tile worker never starts. Upstream recommends excluding it.
    //
    // `@tsparticles/react` is excluded for a different reason: pre-bundled on its
    // own, its `import { useState } from 'react'` resolved to a second interop
    // copy and every render threw "Invalid hook call" at `useState` of null.
    // Served as plain source, it reads the app's single React, which is also
    // what the production build already does.
    exclude: ['maplibre-gl', '@tsparticles/react'],
  },
});
