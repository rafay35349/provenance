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
});
