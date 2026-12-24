// Copies the guides from ../docs (the single source, also read on GitHub) into Starlight pages:
// the first "# Title" becomes the front matter title, and links between guides point to their pages.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, '..', 'docs');
const target = join(root, 'src', 'content', 'docs', 'guides');
const REPO = 'https://github.com/haysec/Waresens';

// docs file -> page slug under /guides/. Internal documents (roadmap, checklists) are never listed here.
const GUIDES = {
  'deployment.md': 'deployment',
  'sso.md': 'sso',
  'phishing.md': 'phishing',
  'native-learning.md': 'course-authoring',
  'interactive-components.md': 'interactions',
  'i18n.md': 'languages',
  'verification.md': 'verification',
};

function rewriteLinks(markdown) {
  return markdown.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, text, href) => {
    if (/^(https?:|mailto:|#)/.test(href)) return match;
    const [path, anchor = ''] = href.split('#');
    const file = path.replace(/^\.\//, '');
    const hash = anchor ? '#' + anchor : '';
    if (GUIDES[file]) return `[${text}](/guides/${GUIDES[file]}/${hash})`;
    if (file.startsWith('../')) return `[${text}](${REPO}/blob/main/${file.slice(3)}${hash})`;
    return text; // an internal document that is not published: keep the words, drop the link
  });
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
for (const [file, slug] of Object.entries(GUIDES)) {
  const text = (await readFile(join(source, file), 'utf8')).replace(/\r\n/g, '\n');
  const heading = text.match(/^# (.+)\n+/);
  if (!heading) throw new Error(`docs/${file} must start with a "# Title" line`);
  const body = rewriteLinks(text.slice(heading.index + heading[0].length));
  const front = [
    '---',
    `title: ${JSON.stringify(heading[1].trim())}`,
    `editUrl: ${REPO}/edit/main/docs/${file}`,
    '---',
    '',
  ].join('\n');
  await writeFile(join(target, `${slug}.md`), front + body);
}
console.log(`Synced ${Object.keys(GUIDES).length} guides from docs/`);
