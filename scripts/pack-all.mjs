// Packs every extension listed in registry.json (extensions/<name> and
// inlet/<name>) into one folder, the same way `npm run pack` does, and
// checks that each zip is there. The release workflow attaches the folder's
// zips to a GitHub release.
//
//   node scripts/pack-all.mjs [folder]      (default: release-zips)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, process.argv[2] || 'release-zips');
const registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'));
const entries = registry.extensions;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const problems = [];
for (const entry of entries) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'pack.mjs'), entry.path], {
    cwd: root,
    env: { ...process.env, PACK_OUT_DIR: out },
    encoding: 'utf8',
  });
  if (result.status !== 0) problems.push(`${entry.id}: ${(result.stderr || result.stdout).trim()}`);
  else if (!fs.existsSync(path.join(out, path.basename(entry.download)))) problems.push(`${entry.id}: ${path.basename(entry.download)} was not made`);
}
const zips = fs.readdirSync(out).filter((f) => f.endsWith('.zip'));
if (problems.length) {
  console.error(problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`${zips.length} zips for ${entries.length} extensions in ${path.relative(root, out)}/`);
