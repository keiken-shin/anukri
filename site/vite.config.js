// The website. Run: npm run site (build), npx vite site (work on it), node site/check.mjs (test the build)
import { defineConfig } from 'vite';
import guide from './guide.mjs';

export default defineConfig({
  root: import.meta.dirname,
  base: './', // it works in any folder of any host
  plugins: [guide()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { fs: { allow: ['..'] } },
});
