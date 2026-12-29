// Take the picture that shows when somebody shares a link to the website: public/share.jpg.
// Run after a change of the first page: npm run site, then node site/share.mjs
import { preview } from 'vite';
import { chromium } from 'playwright';

const server = await preview({ root: import.meta.dirname, configFile: false, preview: { port: 4188 }, logLevel: 'error' });
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto('http://localhost:4188/');
await page.waitForSelector('html[data-ready]');
// A chat shows the picture small, so the words beside the cat are the name and one short line.
await page.addStyleTag({ content: '#nav, #first { visibility: hidden } #home .side { max-width: none; bottom: 215px } #home .side p { font: 500 40px/1.15 var(--say); margin: 0 } #home .side b { display: block; font: 600 104px/1 var(--say) }' });
await page.evaluate(() => (document.querySelector('#home .side p').innerHTML = '<b>anukri</b>It shows you the page<br>behind its answers.'));
await page.waitForTimeout(1500);
await page.screenshot({ path: `${import.meta.dirname}/public/share.jpg`, type: 'jpeg', quality: 88 });
await browser.close();
await server.close();
