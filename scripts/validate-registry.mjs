// Checks registry.json against the extensions it lists: every entry points at
// a folder whose package.json agrees with it, ids and connection folders are
// unique, and every extension folder is listed. Exits 1 with the problems.
// The Inlet entries are checked as scripts/lists.mjs builds them from inlet/,
// so a pull request that adds a source passes before the Lists workflow
// writes its entry into registry.json on main.
import fs from 'node:fs';
import path from 'node:path';
import { root, buildRegistry, inletFolders } from './lists.mjs';

const NAME = /^[a-z0-9-]+$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const TIERS = ['official', 'community'];
// Database: database connections (extensions/). Ingestion: Rosetta Inlet and
// its sources (inlet/). The rest are kept for kinds of extension still to come.
const CATEGORIES = ['database', 'ingestion', 'screen', 'agent', 'file-view', 'tool', 'other'];
// Which folder each category's extensions live in.
const FOLDER_OF = { database: 'extensions', ingestion: 'inlet' };
const REQUIRED = ['id', 'name', 'displayName', 'description', 'version', 'tier', 'category', 'path', 'download', 'studio'];

const problems = [];
const problem = (where, text) => problems.push(`${where}: ${text}`);

for (const item of inletFolders()) item.problems.forEach((text) => problem(`inlet/${item.folder}`, text));
const registry = buildRegistry();
if (registry.schemaVersion !== 1) problem('registry.json', 'schemaVersion must be 1');
const entries = Array.isArray(registry.extensions) ? registry.extensions : [];

// The categories list: the sections Studio shows, each with a display name.
const categories = Array.isArray(registry.categories) ? registry.categories : [];
if (!categories.length) problem('registry.json', 'needs a "categories" list');
const listedCategories = new Set();
for (const category of categories) {
  if (!CATEGORIES.includes(category.id)) problem('registry.json categories', `${category.id} must be one of ${CATEGORIES.join(', ')}`);
  if (!category.displayName) problem('registry.json categories', `${category.id} needs a displayName`);
  if (listedCategories.has(category.id)) problem('registry.json categories', `${category.id} is listed twice`);
  listedCategories.add(category.id);
}

const seenIds = new Set();
const listedPaths = new Set();

for (const entry of entries) {
  const where = `registry entry ${entry.id || '(no id)'}`;
  REQUIRED.filter((key) => !entry[key]).forEach((key) => problem(where, `missing "${key}"`));
  if (seenIds.has(entry.id)) problem(where, 'id is listed twice');
  seenIds.add(entry.id);
  if (entry.tier && !TIERS.includes(entry.tier)) problem(where, `tier must be one of ${TIERS.join(', ')}`);
  if (entry.category && !CATEGORIES.includes(entry.category)) problem(where, `category must be one of ${CATEGORIES.join(', ')}`);
  else if (entry.category && !listedCategories.has(entry.category)) problem(where, `category ${entry.category} is not in the registry's categories list`);
  const folder = FOLDER_OF[entry.category];
  if (folder && entry.path && path.normalize(entry.path).split(path.sep)[0] !== folder) problem(where, `a ${entry.category} extension lives in ${folder}/`);
  if (entry.version && !VERSION.test(entry.version)) problem(where, 'version must be major.minor.patch');
  if (!entry.path) continue;
  listedPaths.add(path.normalize(entry.path));

  const manifestPath = path.join(root, entry.path, 'package.json');
  if (!fs.existsSync(manifestPath)) {
    problem(where, `${entry.path}/package.json not found`);
    continue;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const id = `${manifest.publisher}.${manifest.name}`;
  if (!NAME.test(manifest.name || '') || !NAME.test(manifest.publisher || '')) {
    problem(where, 'package.json name and publisher must be lowercase letters, digits and dashes');
  }
  if (id !== entry.id) problem(where, `id does not match package.json (${id})`);
  if (manifest.name !== entry.name) problem(where, `name does not match package.json (${manifest.name})`);
  if (manifest.version !== entry.version) problem(where, `version does not match package.json (${manifest.version})`);
  if (manifest.displayName !== entry.displayName) problem(where, `displayName does not match package.json (${manifest.displayName})`);
  if (manifest.category !== entry.category) problem(where, `category does not match package.json (${manifest.category})`);
  const studio = manifest.engines && manifest.engines.rosettaStudio;
  if (studio !== entry.studio) problem(where, `studio does not match engines.rosettaStudio (${studio})`);
  if (!manifest.main && !manifest.renderer) problem(where, 'package.json needs "main" or "renderer"');
  ['main', 'renderer'].forEach((key) => {
    if (manifest[key] && !fs.existsSync(path.join(root, entry.path, manifest[key]))) {
      problem(where, `${key} file ${manifest[key]} not found`);
    }
  });
  if (!fs.existsSync(path.join(root, entry.path, 'README.md'))) problem(where, 'README.md missing');
  if (entry.download && !/^https:\/\//.test(entry.download) && !fs.existsSync(path.join(root, entry.download))) {
    problem(where, `download ${entry.download} not found (run npm run pack -- ${entry.name})`);
  }
}

// Every extension folder is listed: extensions/<name> and inlet/<name>.
for (const parent of ['extensions', 'inlet']) {
  const dir = path.join(root, parent);
  if (!fs.existsSync(dir)) continue;
  for (const folder of fs.readdirSync(dir)) {
    const relative = path.normalize(path.join(parent, folder));
    if (fs.statSync(path.join(root, relative)).isDirectory() && fs.existsSync(path.join(root, relative, 'package.json')) && !listedPaths.has(relative)) {
      problem(relative, 'not listed in registry.json');
    }
  }
}
// An Inlet source (category ingestion) needs the Inlet core.
for (const entry of entries) {
  if (entry.category !== 'ingestion' || !entry.path) continue;
  const manifestPath = path.join(root, entry.path, 'package.json');
  if (!fs.existsSync(manifestPath)) continue;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (`${manifest.publisher}.${manifest.name}` !== 'rosetta-studio.inlet' && !(manifest.extensionDependencies || []).includes('rosetta-studio.inlet')) {
    problem(`registry entry ${entry.id}`, 'an Inlet connector must list rosetta-studio.inlet in extensionDependencies');
  }
}

if (problems.length) {
  console.error(problems.map((line) => `- ${line}`).join('\n'));
  process.exit(1);
}
console.log(`registry.json is valid (${entries.length} extension${entries.length === 1 ? '' : 's'})`);
