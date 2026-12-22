// Builds one version of the site, for deploy.yml: node build-site.mjs <source folder> <target folder> <version> [staged]
// Staging builds pass as <staged> the number of their pull request, or main, and get a label that says so.
// Pull requests are built with this file from main. It only copies and changes their files and must never
// run them, because the workflow has access to the secrets.

import fs from 'node:fs';
import path from 'node:path';

const [source, target, version, staged] = process.argv.slice(2);
if (!source || !target || !version) throw new Error('Usage: build-site.mjs <source> <target> <version> [staged]');

const NOT_DEPLOYED = ['.git', '.github', 'dev', 'docs', 'skills', 'supabase', 'AGENTS.md'];
const VERSIONED = ['assets', 'js', 'create', 'play', 'landing.js', 'landing-fan.js'];
const PAGES = ['index.html', 'create/index.html', 'play/index.html'];

// Added here, not in the app, so staging shows it for every pull request, however old its branch is.
const STAGING_LABEL_CSS = `
.staging-label {
  position: fixed;
  top: env(safe-area-inset-top);
  left: 50%;
  transform: translateX(-50%);
  z-index: 100;
  padding: var(--space-half) var(--space-2);
  border: var(--line-width) solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
  font-size: var(--font-size-tiny);
  line-height: var(--line-height-tight);
  white-space: nowrap;
}
@media print { .staging-label { display: none; } }
`;

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SPOTIFY_CLIENT_ID, HOSTNAME, GITHUB_REPOSITORY } = process.env;
const REPLACEMENTS = {
  'js/supabase.js': [
    ['YOUR_SUPABASE_URL', SUPABASE_URL],
    ['YOUR_SUPABASE_PUBLISHABLE_KEY', SUPABASE_PUBLISHABLE_KEY]
  ],
  'play/app.js': [['YOUR_SPOTIFY_CLIENT_ID', SPOTIFY_CLIENT_ID]],
  'create/app.js': [
    ['YOUR_SPOTIFY_CLIENT_ID', SPOTIFY_CLIENT_ID],
    ['<YOUR-HOSTNAME>', HOSTNAME]
  ]
};

const inTarget = file => path.join(target, file);

fs.cpSync(source, target, {
  recursive: true,
  filter: file => {
    if (NOT_DEPLOYED.includes(path.relative(source, file))) return false;
    // The upload follows links, so a link could publish any file of the runner.
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`${file}: links are not allowed`);
    return true;
  }
});

// Fill in the placeholders; fail if a secret or placeholder is missing.
for (const [file, pairs] of Object.entries(REPLACEMENTS)) {
  let content = fs.readFileSync(inTarget(file), 'utf8');
  for (const [placeholder, value] of pairs) {
    if (!value) throw new Error(`Missing secret for ${placeholder}`);
    if (!content.includes(placeholder)) throw new Error(`${file}: placeholder ${placeholder} not found`);
    content = content.replaceAll(placeholder, () => value);
  }
  fs.writeFileSync(inTarget(file), content);
}

// Before versioning, so the styles of the label are part of the versioned copy.
if (staged) {
  const number = /^\d+$/.test(staged) ? staged : '';
  const text = `Staging · ${number ? `PR #${number}` : 'main'} · ${version.slice(0, 7)}`;
  const label = number
    ? `<a class="staging-label" href="https://github.com/${GITHUB_REPOSITORY}/pull/${number}">${text}</a>`
    : `<span class="staging-label">${text}</span>`;
  fs.appendFileSync(inTarget('assets/site.css'), STAGING_LABEL_CSS);
  for (const page of PAGES) {
    const html = fs.readFileSync(inTarget(page), 'utf8');
    if (!html.includes('</body>')) throw new Error(`${page}: </body> not found`);
    fs.writeFileSync(inTarget(page), html.replace('</body>', () => `  ${label}\n</body>`));
  }
}

// Browsers cache every file on its own for 10 minutes, so an old page could run with new scripts.
// A folder per version keeps them together; js/reload-outdated.js handles pages whose folder is gone.
// It is named after the commit, so a new staging version leaves the files of the live site where they are.
const folder = `v/${version}`;
for (const item of VERSIONED) {
  fs.cpSync(inTarget(item), inTarget(`${folder}/${item}`), { recursive: true, filter: file => !file.endsWith('.html') });
}
for (const page of PAGES) {
  const base = path.posix.dirname(page);
  let count = 0;
  const html = fs.readFileSync(inTarget(page), 'utf8').replace(/(src|href)="([^":?#]+\.(?:js|css))"/g, (match, name, url) => {
    const file = path.posix.join(base, url);
    if (file === 'js/reload-outdated.js') return match; // must exist for pages of every version
    if (!fs.existsSync(inTarget(`${folder}/${file}`))) throw new Error(`${page}: ${url} not found`);
    count += 1;
    return `${name}="${path.posix.relative(base, `${folder}/${file}`)}"`;
  });
  if (!count) throw new Error(`${page}: no scripts or styles found`);
  fs.writeFileSync(inTarget(page), html);
}
