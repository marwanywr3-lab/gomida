import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
/** `vite build` → dist/ for a web host. `vite build --mode single` → one HTML file that opens with a double click. */
export default defineConfig(({ mode }) => ({
  base: './', assetsInclude: ['**/*.glb', '**/*.bin'], json: { stringify: true },
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  build: { target: 'es2022', outDir: mode === 'single' ? 'dist-single' : 'dist', chunkSizeWarningLimit: 20000, assetsInlineLimit: mode === 'single' ? 1e8 : 4096 },
}));
