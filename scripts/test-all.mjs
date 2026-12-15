// Runs `node --test` in every extension that has a tests/ folder.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensions = path.join(root, 'extensions');
let failed = false;
for (const name of fs.readdirSync(extensions)) {
  const tests = path.join(extensions, name, 'tests');
  if (!fs.existsSync(tests)) continue;
  console.log(`\n# ${name}`);
  const result = spawnSync(process.execPath, ['--test', 'tests/'], {
    cwd: path.join(extensions, name),
    stdio: 'inherit',
  });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
