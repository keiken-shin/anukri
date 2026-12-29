// Fills the page: the guide from guide.md and the docs of the repo, and the icons from the code. So they cannot disagree.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { createServer } from 'vite';
import { SECTIONS, SETTINGS } from '../src/components/settings/settings.ts';

const repo = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, repo), 'utf8').replace(/\r/g, '');
const release = JSON.parse(read('site/release.json')); // Empty until the first release for everyone: then the @@soon: lines go away
const DOCS = { setup: 'docs/setup-guide.md', how: 'docs/how-it-works.md', tests: 'docs/model-tests.md', readme: 'README.md' };

/** The text under one heading of a document. Its own headings become bold lines, which are the parts of a topic. */
function part(doc, heading) {
  const lines = read(DOCS[doc]).split('\n');
  const from = lines.findIndex((l) => /^#+ /.test(l) && l.replace(/^#+ /, '').trim() === heading);
  if (from < 0) throw Error(`The guide wants "${heading}", and ${DOCS[doc]} does not have it.`);
  const depth = lines[from].indexOf(' ');
  let to = from + 1;
  for (let code = false; to < lines.length; to++) {
    if (/^\s*```/.test(lines[to])) code = !code;
    if (!code && /^#+ /.test(lines[to]) && (lines[to].indexOf(' ') <= depth || depth === 1)) break;
  }
  return lines.slice(from + 1, to).join('\n').trim().replace(/^#{2,} (.*)$/gm, '**$1**');
}

// Settings that explain themselves on their own page of the app, and so have no sentence in the code
const ELSEWHERE = {
  'Your personas': 'Add one, change it, or delete it. More is under [Personas](#guide-personas).',
  'What leaves this computer': 'The list of everything that goes out. It is also here: [What goes out, and when](#guide-privacy).',
  'Keyboard shortcuts': 'The list of all keys. It is also here: [Shortcuts](#guide-shortcuts).',
  'What the name means': 'First the intent, then the doing. More is on the page [Brand](#brand).',
  'What the logo says': 'A book, a cat, and its two eyes. You can fold it on the page [Brand](#brand).',
};
const missing = (title) => {
  throw Error(`The setting "${title}" has no sentence for the guide.`);
};
const settings = () =>
  Object.entries(SECTIONS)
    .map(([id, s]) => `**${s.title}**\n\n${s.about}\n\n` + Object.values(SETTINGS).filter((x) => x.section === id).map((x) => `- **${x.title}.** ${x.about ?? ELSEWHERE[x.title] ?? missing(x.title)}`).join('\n'))
    .join('\n\n');

function shortcuts() {
  const list = read('src/components/settings/ShortcutsPanel.tsx').match(/= (\[\n[\s\S]*?\n\]);/);
  if (!list) throw Error('The list of keys in ShortcutsPanel.tsx has a new form.');
  const rows = new Function(`return ${list[1]}`)().map(([what, keys]) => `| ${what.startsWith('The next source') ? keys.map((k) => `\`${k}\``).join(' and ') : `\`${keys.join('+')}\``} | ${what} |`);
  return ['| Keys | What they do |', '|---|---|', ...rows].join('\n');
}

/** Links between the documents become links between topics. All others go to GitHub. */
const TOPIC = { 'model-tests.md': 'tests', 'setup-guide.md': 'team', 'how-it-works.md': 'how' };
const PLACE = { 'what-leaves-the-pc': 'privacy', 'other-model-servers': 'servers' };
function address(url) {
  if (/^(https?:|#)/.test(url)) return url;
  const [file, place] = url.split('#');
  const topic = PLACE[place] ?? TOPIC[file.split('/').at(-1)];
  return topic ? `#guide-${topic}` : `https://github.com/keiken-shin/anukri/blob/main/${file}`;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const words = (k) => (typeof k === 'string' ? k : Array.isArray(k) ? k.map(words).join('') : words(k?.props?.children ?? ''));

function article(text) {
  const head = text.slice(0, text.indexOf('\n'));
  const [id, group, art, title] = head.split('|').map((s) => s.trim());
  const body = text.slice(head.length + 1).replace(/@@(\w+)(?::([^@]+))?@@/g, (_, what, heading) => (what === 'soon' ? (release.version ? '' : heading) : what === 'settings' ? settings() : what === 'shortcuts' ? shortcuts() : part(what, heading)));
  const components = {
    a: ({ href, children }) => h('a', { href: address(href) }, children),
    table: ({ children }) => h('div', { className: 'scroll' }, h('table', null, children)),
    // A line that is only bold is the heading of a part, with an address of its own.
    p: ({ node, children }) => {
      const only = node.children.length === 1 && node.children[0].tagName === 'strong';
      return only ? h('h2', { id: `guide-${id}/${slug(words(children))}` }, words(children)) : h('p', null, children);
    },
  };
  const html = renderToStaticMarkup(h(Markdown, { remarkPlugins: [remarkGfm], components }, body));
  return { id, group, art, title, html };
}
const show = (t) => `<article id="guide-${t.id}" data-group="${t.group}" data-art="${t.art}" data-title="${t.title}">${t.html}</article>`;

/* What search engines and link previews read. SITE_URL is where the website really is: the job on GitHub asks GitHub for it. */
const SITE = (process.env.SITE_URL || 'https://anukri.com').replace(/^http:/, 'https:').replace(/\/*$/, '/');
const safe = (s) => s.replace(/&(?!\w+;|#)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const data = (o) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o }).replace(/</g, '\\u003c')}</script>`;
const head = ({ title, share = title, about, path = '', more }) => `<title>${safe(title)}</title>
<meta name="description" content="${safe(about)}">
<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Anukri">
<meta property="og:title" content="${safe(share)}">
<meta property="og:description" content="${safe(about)}">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}share.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Anukri cat, drawn with one brush line. Don't take my word for it.">
<meta name="twitter:card" content="summary_large_image">
${data(more)}`;

const HOME = head({
  title: 'Anukri - answers from your documents, with the page that proves them',
  share: "Don't take my word for it.",
  about: 'A free Windows app that reads your documents with you, shows the page behind its answers, and warns you when a number is not there.',
  more: {
    '@graph': [
      { '@type': 'WebSite', name: 'Anukri', url: SITE },
      {
        '@type': 'SoftwareApplication', name: 'Anukri', url: SITE, image: `${SITE}share.jpg`, applicationCategory: 'BusinessApplication', operatingSystem: 'Windows',
        description: 'A desktop app that reads your documents with you, shows the page behind its answers, warns you when a number is not in its source, and helps you write. The language model runs on your own computer.',
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }, license: 'https://www.apache.org/licenses/LICENSE-2.0', sameAs: 'https://github.com/keiken-shin/anukri',
      },
    ],
  },
});

/* The guide a second time, as plain pages with an address of their own. A search engine does not see what stands behind a "#". */
const BAND = { Begin: '#ffd25e', Read: '#a9c9f1', Work: '#f7b69b', 'Run it': '#b7dcc3', Trust: '#ffd25e', 'Under the floor': '#a9c9f1' };
function first(html) {
  const text = html.replace(/<\/(?:p|li|h2|t[dh])>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return text.length < 156 ? text : `${text.slice(0, 152).replace(/\s+\S*$/, '')}...`;
}
/** Links inside the app of pages become links between the plain ones. `up` leads to the first page. */
const plain = (html, up) => html
  .replace(/href="#guide-([a-z]+)((?:\/[^"]*)?)"/g, (_, id, part) => `href="${up}guide/${id}/${part && `#guide-${id}${part}`}"`)
  .replace(/href="#guide"/g, `href="${up}guide/"`)
  .replace(/href="#/g, `href="${up}#`);

function pages(topics, built, out) {
  const nav = built.match(/<nav id="nav"[\s\S]*?<\/nav>/)[0].replace('href="#guide"', 'href="#guide" aria-current="page"');
  const files = built.match(/<link rel="(?:stylesheet|icon)"[^>]*>/g).join('\n');
  const groups = Map.groupBy(topics, (t) => t.group);
  const to = (t, now) => `<a href="#guide-${t.id}"${t === now ? ' aria-current="page"' : ''}>${t.title}</a>`;
  const write = (path, up, top, body, reading) => {
    mkdirSync(`${out}/${path}`, { recursive: true });
    writeFileSync(`${out}/${path}index.html`, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${head(top)}
<meta name="theme-color" content="${reading ? BAND[reading] : '#a9c9f1'}">
${files.replace(/"\.\//g, `"${up}`)}
</head>
<body class="read plain${reading ? ` reading" style="--band:${BAND[reading]}` : ''}" data-at="guide">
${plain(nav, up)}
<main id="book">
${plain(body, up).replace(/src="art/g, `src="${up}art`)}
</main>
</body>
</html>
`);
  };
  const crumbs = (...list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + path })) });

  const rows = [...groups].map(([name, all]) => `<section><img src="art/${all[0].art}.webp" alt=""><div><h2>${name}</h2><div>${all.map((t) => to(t)).join('')}</div></div></section>`).join('\n');
  write('guide/', '../', { title: 'The guide to Anukri', about: 'How to install Anukri, ask your documents, check the sources, write drafts, choose a model, and know what leaves your computer.', path: 'guide/', more: crumbs(['Anukri', ''], ['Guide', 'guide/']) },
    `<header class="top"><h1 class="big">Guide</h1></header>\n<div class="view"><nav id="list" aria-label="All topics">${rows}</nav></div>`);

  topics.forEach((t, i) => {
    const path = `guide/${t.id}/`, side = [...groups].map(([name, all]) => `<details name="group"${name === t.group ? ' open' : ''}><summary>${name}</summary>${all.map((x) => to(x, t)).join('')}</details>`).join('');
    const turn = (x, word, c) => (x ? `<a class="${c}" href="#guide-${x.id}"><small>${word}</small><b>${x.title}</b></a>` : '');
    write(path, '../../', { title: `${t.title} - Anukri guide`, about: first(t.html), path, more: crumbs(['Anukri', ''], ['Guide', 'guide/'], [t.title, path]) },
      `<header class="top"><p id="group">${t.group}</p><h1 class="big" id="title">${t.title}</h1><img id="art" src="art/${t.art}.webp" alt=""></header>
<div class="view" data-view="guide"><aside id="side"><nav id="topics" aria-label="Topics">${side}</nav></aside>
<div id="text"><div id="chapters"><article class="open">${t.html}</article></div><nav id="turn" aria-label="The topic before and the next one">${turn(topics[i - 1], 'Before', 'before')}${turn(topics[i + 1], 'Next', 'next')}</nav></div></div>`, t.group);
  });

  const all = ['', 'guide/', ...topics.map((t) => `guide/${t.id}/`)];
  writeFileSync(`${out}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(`${out}/robots.txt`, `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
}

async function icons() {
  const vite = await createServer({ configFile: false, root: import.meta.dirname, server: { middlewareMode: true, hmr: false, ws: false, watch: null, fs: { strict: false } }, appType: 'custom', logLevel: 'error' });
  const all = await vite.ssrLoadModule('../src/components/icons/index.tsx');
  await vite.close();
  const grid = Object.entries(all).filter(([, Icon]) => typeof Icon !== 'string')
    .map(([name, Icon]) => `<button type="button" aria-label="${name.replace(/Icon$/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2')}">${renderToStaticMarkup(h(Icon))}</button>`)
    .join('');
  return { grid, one: (name) => renderToStaticMarkup(h(all[name])) };
}

const topics = () => readFileSync(new URL('guide.md', import.meta.url), 'utf8').replace(/\r/g, '').split(/^=== /m).slice(1).map(article);

export default () => ({
  name: 'anukri-guide',
  transformIndexHtml: {
    order: 'pre',
    async handler(page) {
      const { grid, one } = await icons(), fill = { head: HOME, guide: topics().map(show).join('\n'), icons: grid };
      return page.replace(/<!--(head|guide|icons)-->/g, (_, k) => fill[k]).replace(/<!--icon:(\w+)-->/g, (_, name) => one(name));
    },
  },
  writeBundle: ({ dir }) => pages(topics(), readFileSync(`${dir}/index.html`, 'utf8'), dir),
});
