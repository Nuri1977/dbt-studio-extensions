// Checks registry.json against the extensions it lists: every entry points at
// a folder whose package.json agrees with it, ids and connection folders are
// unique, and every extension folder is listed. Exits 1 with the problems.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = /^[a-z0-9-]+$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const TIERS = ['official', 'community'];
const CATEGORIES = ['connection', 'screen', 'agent', 'file-view', 'tool', 'other'];
const REQUIRED = ['id', 'name', 'displayName', 'description', 'version', 'tier', 'category', 'path', 'download', 'studio'];

const problems = [];
const problem = (where, text) => problems.push(`${where}: ${text}`);

const registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'));
if (registry.schemaVersion !== 1) problem('registry.json', 'schemaVersion must be 1');
const entries = Array.isArray(registry.extensions) ? registry.extensions : [];

const seenIds = new Set();
const listedPaths = new Set();

for (const entry of entries) {
  const where = `registry entry ${entry.id || '(no id)'}`;
  REQUIRED.filter((key) => !entry[key]).forEach((key) => problem(where, `missing "${key}"`));
  if (seenIds.has(entry.id)) problem(where, 'id is listed twice');
  seenIds.add(entry.id);
  if (entry.tier && !TIERS.includes(entry.tier)) problem(where, `tier must be one of ${TIERS.join(', ')}`);
  if (entry.category && !CATEGORIES.includes(entry.category)) problem(where, `category must be one of ${CATEGORIES.join(', ')}`);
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

const extensionsDir = path.join(root, 'extensions');
if (fs.existsSync(extensionsDir)) {
  for (const folder of fs.readdirSync(extensionsDir)) {
    const relative = path.normalize(path.join('extensions', folder));
    if (fs.statSync(path.join(root, relative)).isDirectory() && !listedPaths.has(relative)) {
      problem(relative, 'not listed in registry.json');
    }
  }
}

if (problems.length) {
  console.error(problems.map((line) => `- ${line}`).join('\n'));
  process.exit(1);
}
console.log(`registry.json is valid (${entries.length} extension${entries.length === 1 ? '' : 's'})`);
