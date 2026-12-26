// The website. Run: npm run site (build), npx vite site (work on it), node site/check.mjs (test the build)
import { defineConfig } from 'vite';
import guide from './guide.mjs';

// A style file in the head holds back the whole page. After #load it holds back only what comes behind it, so the cat is there at once.
const late = {
  name: 'styles-after-the-loader',
  transformIndexHtml: {
    order: 'post',
    handler(page) {
      const links = page.match(/<link rel="stylesheet"[^>]*>/g) ?? [];
      return links.reduce((p, l) => p.replace(l, ''), page).replace('<!--styles-->', () => links.join('\n'));
    },
  },
};

export default defineConfig({
  root: import.meta.dirname,
  base: './', // it works in any folder of any host
  plugins: [guide(), late],
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { fs: { allow: ['..'] } },
});
