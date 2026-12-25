// Builds the shared Inlet lists from each Inlet folder, so adding a source
// only adds files inside inlet/<folder>/:
//   - the Inlet entries of registry.json (category ingestion),
//   - the Inlet table in README.md, in inlet/README.md and in TESTING.md.
// Each entry comes from the folder's package.json (id, name, displayName,
// description, version, category, engines.rosettaStudio) and listing.json
// (the table text, and any registry field that differs from the defaults).
//
//   node scripts/lists.mjs          write the four files
//   node scripts/lists.mjs --check  exit 1 if any of them is out of date
//
// After a pull request is merged, the Lists workflow runs this on main and
// commits the result, so a pull request leaves these files alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REGISTRY_DEFAULTS = {
  tier: 'official',
  author: 'Rosetta Studio core team',
  repository: 'https://github.com/Nuri1977/rosetta-studio-extensions',
};
// listing.json fields that may replace a registry default or package.json value.
const REGISTRY_OVERRIDES = ['description', 'tier', 'author', 'repository'];
const TESTING_KEYS = ['how', 'realAccount', 'tester', 'evidence', 'notes'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Every Inlet folder with a package.json: the core first, then the sources by
// display name. Each is { folder, manifest, listing, problems }.
export function inletFolders(base = root) {
  const dir = path.join(base, 'inlet');
  const out = [];
  for (const folder of fs.readdirSync(dir)) {
    const manifestPath = path.join(dir, folder, 'package.json');
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = readJson(manifestPath);
    const listingPath = path.join(dir, folder, 'listing.json');
    const problems = [];
    let listing = {};
    if (!fs.existsSync(listingPath)) problems.push('listing.json missing (copy one from another source)');
    else {
      listing = readJson(listingPath);
      if (!listing.readme) problems.push('listing.json needs "readme" (the README.md table text)');
      if (!listing.inletReadme) problems.push('listing.json needs "inletReadme" (the inlet/README.md table text)');
      if (!listing.testing || typeof listing.testing !== 'object') problems.push('listing.json needs "testing" (the TESTING.md table cells)');
      else if (!listing.testing.how || !listing.testing.realAccount) problems.push('listing.json "testing" needs "how" and "realAccount"');
      const extra = Object.keys(listing.registry || {}).filter((key) => !REGISTRY_OVERRIDES.includes(key));
      if (extra.length) problems.push(`listing.json "registry" may only set ${REGISTRY_OVERRIDES.join(', ')} (not ${extra.join(', ')})`);
      const text = JSON.stringify(listing);
      if (text.includes('|') || text.includes('\\n')) problems.push('listing.json text may not contain | or line breaks (it goes in a table)');
    }
    out.push({ folder, manifest, listing, problems });
  }
  const isCore = (item) => item.folder === 'core';
  return out.sort((a, b) => (isCore(b) - isCore(a))
    || String(a.manifest.displayName).localeCompare(String(b.manifest.displayName), 'en', { sensitivity: 'base', numeric: true })
    || a.folder.localeCompare(b.folder));
}

function registryEntry({ folder, manifest, listing }) {
  const id = `${manifest.publisher}.${manifest.name}`;
  const own = listing.registry || {};
  return {
    id,
    name: manifest.name,
    displayName: manifest.displayName,
    description: own.description || manifest.description,
    version: manifest.version,
    tier: own.tier || REGISTRY_DEFAULTS.tier,
    category: manifest.category,
    path: `inlet/${folder}`,
    download: `dist/${id}-${manifest.version}.zip`,
    studio: manifest.engines && manifest.engines.rosettaStudio,
    author: own.author || REGISTRY_DEFAULTS.author,
    repository: own.repository || REGISTRY_DEFAULTS.repository,
  };
}

// registry.json as it should be: the committed file with its Inlet entries
// replaced by ones built from the folders, in the same place.
export function buildRegistry(base = root) {
  const registry = readJson(path.join(base, 'registry.json'));
  const inlet = inletFolders(base).map(registryEntry);
  const isInlet = (entry) => entry.category === 'ingestion' || String(entry.path || '').startsWith('inlet/');
  const list = registry.extensions || [];
  let at = list.findIndex(isInlet);
  const others = list.filter((entry) => !isInlet(entry));
  if (at < 0) at = others.length;
  else at = list.slice(0, at).filter((entry) => !isInlet(entry)).length;
  registry.extensions = [...others.slice(0, at), ...inlet, ...others.slice(at)];
  return registry;
}

const row = (cells) => `|${cells.map((cell) => (cell ? ` ${cell} ` : ' ')).join('|')}|`;

const TABLES = {
  'README.md': {
    header: ['Extension', 'Id', 'Tier', 'Adds'],
    row: (item, entry) => [`[${entry.displayName}](inlet/${item.folder})`, `\`${entry.id}\``, entry.tier, item.listing.readme],
  },
  'inlet/README.md': {
    header: ['Extension', 'Id', 'Folder', 'What it is'],
    row: (item, entry) => [`[${entry.displayName}](${item.folder})`, `\`${entry.id}\``, `\`inlet/${item.folder}\``, item.listing.inletReadme],
  },
  'TESTING.md': {
    header: ['Name', 'Folder', 'How tested so far', 'Real account', 'Tester', 'Evidence', 'Notes'],
    row: (item, entry) => [`[${entry.displayName}](inlet/${item.folder})`, `\`inlet/${item.folder}\``, ...TESTING_KEYS.map((key) => (item.listing.testing || {})[key] || '')],
  },
};
const START = '<!-- inlet-list start: built by `npm run lists` from each inlet/<folder>/listing.json; edit those, not this table -->';
const END = '<!-- inlet-list end -->';

// { 'registry.json': text, 'README.md': text, ... } as they should be.
export function buildFiles(base = root) {
  const items = inletFolders(base);
  const files = { 'registry.json': `${JSON.stringify(buildRegistry(base), null, 2)}\n` };
  for (const [file, table] of Object.entries(TABLES)) {
    const text = fs.readFileSync(path.join(base, file), 'utf8');
    const start = text.indexOf(START);
    const end = text.indexOf(END);
    if (start < 0 || end < start) throw new Error(`${file}: the ${START} … ${END} markers are missing`);
    const lines = [row(table.header), row(table.header.map(() => '---')).replace(/ /g, ''), ...items.map((item) => row(table.row(item, registryEntry(item))))];
    files[file] = `${text.slice(0, start)}${START}\n${lines.join('\n')}\n${text.slice(end)}`;
  }
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const problems = inletFolders().flatMap((item) => item.problems.map((text) => `inlet/${item.folder}: ${text}`));
  if (problems.length) {
    console.error(problems.map((line) => `- ${line}`).join('\n'));
    process.exit(1);
  }
  const stale = [];
  for (const [file, text] of Object.entries(buildFiles())) {
    const target = path.join(root, file);
    if (fs.readFileSync(target, 'utf8') === text) continue;
    stale.push(file);
    if (!check) fs.writeFileSync(target, text);
  }
  if (check && stale.length) {
    console.error(`Out of date: ${stale.join(', ')} (run npm run lists)`);
    process.exit(1);
  }
  console.log(stale.length ? `Updated ${stale.join(', ')}` : 'The Inlet lists are up to date');
}
