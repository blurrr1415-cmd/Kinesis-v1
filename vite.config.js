import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // the built app works from any folder
  appType: 'mpa', // a missing file is a 404, so the app can tell when the tracking model isn’t installed
  server: { port: 5188, host: 'localhost' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
