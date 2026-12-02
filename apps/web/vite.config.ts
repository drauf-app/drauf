import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // shadcn/ui component sources import from `@/…` (src/).
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // The dev server proxies API calls to a locally running @drauf/server.
    proxy: {
      '/api': { target: 'http://localhost:3000', ws: true },
      '/healthz': { target: 'http://localhost:3000' },
      // Instance icon files (#71) are served by the API server.
      '/icons': { target: 'http://localhost:3000' },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
  },
});
