// Fills the page: the guide from guide.md and the docs of the repo, and the icons from the code. So they cannot disagree.
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { createServer } from 'vite';
import { SECTIONS, SETTINGS } from '../src/components/settings/settings.ts';

const repo = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, repo), 'utf8').replace(/\r/g, '');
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
  const body = text.slice(head.length + 1).replace(/@@(\w+)(?::([^@]+))?@@/g, (_, what, heading) => (what === 'settings' ? settings() : what === 'shortcuts' ? shortcuts() : part(what, heading)));
  const components = {
    a: ({ href, children }) => h('a', { href: address(href) }, children),
    table: ({ children }) => h('div', { className: 'scroll' }, h('table', null, children)),
    // A line that is only bold is the heading of a part, with an address of its own.
    p: ({ node, children }) => {
      const only = node.children.length === 1 && node.children[0].tagName === 'strong';
      return only ? h('h3', { id: `guide-${id}/${slug(words(children))}` }, words(children)) : h('p', null, children);
    },
  };
  const html = renderToStaticMarkup(h(Markdown, { remarkPlugins: [remarkGfm], components }, body));
  return `<article id="guide-${id}" data-group="${group}" data-art="${art}" data-title="${title}">${html}</article>`;
}

async function icons() {
  const vite = await createServer({ configFile: false, root: import.meta.dirname, server: { middlewareMode: true, hmr: false, ws: false, watch: null, fs: { strict: false } }, appType: 'custom', logLevel: 'error' });
  const all = await vite.ssrLoadModule('../src/components/icons/index.tsx');
  await vite.close();
  return Object.entries(all).filter(([, Icon]) => typeof Icon !== 'string')
    .map(([name, Icon]) => `<button type="button" aria-label="${name.replace(/Icon$/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2')}">${renderToStaticMarkup(h(Icon))}</button>`)
    .join('');
}

export default () => ({
  name: 'anukri-guide',
  transformIndexHtml: {
    order: 'pre',
    async handler(page) {
      const topics = readFileSync(new URL('guide.md', import.meta.url), 'utf8').replace(/\r/g, '').split(/^=== /m).slice(1);
      const fill = { guide: topics.map(article).join('\n'), icons: await icons() };
      return page.replace(/<!--(guide|icons)-->/g, (_, k) => fill[k]);
    },
  },
});
