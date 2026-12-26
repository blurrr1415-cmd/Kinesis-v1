import { defineConfig } from 'vite';

// Builds the reusable library in lib/ (npm run build:lib). three stays a normal dependency.
export default defineConfig({
  publicDir: false,
  build: { outDir: 'lib/dist', emptyOutDir: true, target: 'es2022', minify: false, lib: { entry: 'lib/index.js', formats: ['es'], fileName: 'index' }, rollupOptions: { external: ['three'] } },
});
