// Runs the live tests (tests/live.js) of every extension, or of the ones named
// on the command line, against real databases, and prints one line each:
//
//   npm run test:live                      settings from your environment
//   npm run test:live:local                settings from scripts/live/local.env
//   npm run test:live -- trino hive        only these extensions
//   npm run test:live -- --env my.env      settings from another file
//
// An extension whose database is not configured or not reachable is skipped,
// not failed. See scripts/live/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensions = path.join(root, 'extensions');
const inletDir = path.join(root, 'inlet');
const args = process.argv.slice(2);
const env = { ...process.env };

const envAt = args.indexOf('--env');
if (envAt !== -1) {
  const file = path.resolve(args[envAt + 1]);
  args.splice(envAt, 2);
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    // The shell's own variables win over the file.
    if (match && process.env[match[1]] === undefined) env[match[1]] = match[2];
  }
}

// Database extensions by folder name; Inlet extensions as inlet/<name>.
const folderOf = (name) => (name.startsWith('inlet/') ? path.join(root, name) : path.join(extensions, name));
const inletNames = fs.existsSync(inletDir) ? fs.readdirSync(inletDir).map((name) => `inlet/${name}`) : [];
const names = [...fs.readdirSync(extensions), ...inletNames]
  .filter((name) => fs.existsSync(path.join(folderOf(name), 'tests', 'live.js')))
  .filter((name) => !args.length || args.includes(name))
  .sort();

const rows = [];
let failed = false;
for (const name of names) {
  const started = Date.now();
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/live.js'], {
    cwd: folderOf(name),
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${run.stdout || ''}${run.stderr || ''}`;
  const count = (label) => Number((new RegExp(`^# ${label} (\\d+)`, 'm').exec(out) || [])[1] || 0);
  const pass = count('pass');
  const fail = count('fail') + (run.status !== 0 && !count('fail') ? 1 : 0);
  const skip = count('skipped');
  const reason = (/# SKIP (.*)$/m.exec(out) || [])[1] || '';
  let result = 'pass';
  if (fail) result = 'FAIL';
  else if (!pass && skip) result = 'skipped';
  if (fail) {
    failed = true;
    process.stdout.write(`\n# ${name}\n${out}\n`);
  }
  rows.push({ name, result, pass, fail, skip, seconds: ((Date.now() - started) / 1000).toFixed(0), reason: result === 'skipped' ? reason : skip ? `(${skip} skipped: ${reason})` : '' });
}

const width = Math.max(...rows.map((row) => row.name.length), 9);
console.log(`\n${'extension'.padEnd(width)}  result   pass fail skip  time  note`);
for (const row of rows) {
  console.log(
    `${row.name.padEnd(width)}  ${row.result.padEnd(7)}  ${String(row.pass).padStart(4)} ${String(row.fail).padStart(4)} ${String(row.skip).padStart(4)}  ${`${row.seconds}s`.padStart(4)}  ${row.reason}`,
  );
}
const tally = (result) => rows.filter((row) => row.result === result).length;
console.log(`\n${tally('pass')} passed, ${tally('FAIL')} failed, ${tally('skipped')} skipped`);
process.exit(failed ? 1 : 0);
