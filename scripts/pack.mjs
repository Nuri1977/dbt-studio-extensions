// Builds dist/<publisher.name>-<version>.zip from extensions/<name> (or
// inlet/<name>), the file
// Studio installs with Settings > Extensions > Install from file. Tests, the
// evidence screenshots, an Inlet folder's listing.json (text for the repo's lists) and dot files stay out. No dependencies: the zip is written with node:zlib.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2];
if (!name) {
  console.error('Usage: npm run pack -- <extension folder name>   (or a path such as inlet/core)');
  process.exit(1);
}
// A database extension is named by its folder in extensions/; an Inlet
// extension by its path (inlet/core, inlet/source-duckdb).
const source = name.includes('/') ? path.join(root, name) : path.join(root, 'extensions', name);
if (!fs.existsSync(path.join(source, 'package.json'))) {
  console.error(`No extension at ${path.relative(root, source)}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
const id = `${manifest.publisher}.${manifest.name}`;
// PACK_OUT_DIR puts the zip somewhere else than dist/ (the release workflow uses it).
const outDir = process.env.PACK_OUT_DIR ? path.resolve(process.env.PACK_OUT_DIR) : path.join(root, 'dist');
const target = path.join(outDir, `${id}-${manifest.version}.zip`);

const SKIP = new Set(['tests', 'evidence', 'node_modules', '__pycache__']);
const files = [];
const walk = (folder) => {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    if (folder === source && entry.name === 'listing.json') continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(full);
  }
};
walk(source);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

// A fixed date, so packing the same files gives the same zip.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const locals = [];
const centrals = [];
let offset = 0;
for (const file of files) {
  // Files sit at the top of the zip, so the zip is the extension folder.
  const entryName = Buffer.from(path.relative(source, file).split(path.sep).join('/'));
  const data = fs.readFileSync(file);
  const packed = zlib.deflateRawSync(data, { level: 9 });
  const crc = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(entryName.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, entryName, packed);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(DOS_TIME, 12);
  central.writeUInt16LE(DOS_DATE, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(entryName.length, 28);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, entryName);

  offset += local.length + entryName.length + packed.length;
}
const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, Buffer.concat([...locals, ...centrals, end]));
console.log(`${path.relative(root, target)}: ${files.length} files`);
