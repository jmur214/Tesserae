import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * satellite.js re-exports a WebAssembly bulk propagator from its index. The
 * app uses only the JavaScript SGP4 (the one checked against the reference
 * vectors), and the WebAssembly build pulls in Node modules and a threaded
 * worker that cannot be bundled for the browser. Its re-export is replaced
 * with an empty module.
 */
function satelliteWithoutWasm(): Plugin {
  const STUB = '\0satellite-js-wasm-stub';
  return {
    name: 'satellite-js-without-wasm',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './wasm/index.js' && importer && /satellite\.js[\\/]dist[\\/]index\.js$/.test(importer)) return STUB;
      return null;
    },
    load(id) {
      return id === STUB ? 'export {};' : null;
    },
  };
}

export default defineConfig({
  plugins: [react(), satelliteWithoutWasm()],
  worker: { format: 'es', plugins: () => [satelliteWithoutWasm()] },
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
