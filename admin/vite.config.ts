import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served by the backend at /admin/. In development, API and media calls are proxied to the backend.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000', '/media': 'http://localhost:4000' },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
