import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4600' },
  },
  build: {
    outDir: 'dist',
    // Never inline assets as data: URLs; the content policy allows fonts from this origin only.
    assetsInlineLimit: 0,
    sourcemap: true,
  },
});
