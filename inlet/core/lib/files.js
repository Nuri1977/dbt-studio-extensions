'use strict';
// Reading files for Inlet sources that read folders of files (an SFTP
// server, an S3 bucket, a local folder): CSV, TSV, JSON lines and JSON,
// gzip-compressed or not.
//
// A source gives a provider, which lists files and opens one:
//
//   provider.list()      -> [{ path, size, modified }]   modified: Date or ISO text
//   provider.open(path)  -> a Node readable stream (or any async iterable of Buffers)
//
// and a list of file groups. Each group is one stream: the files that match
// its patterns, read in the format it names, with the columns found in a
// sample of the newest files. Every record also gets the file it came from,
// the file's modified time and its row number in the file.
//
// Incremental reads go by the files' modified times: a sync reads the files
// changed since the last one, whole, in order of modified time. The cursor
// is saved after each file, with the files read at that exact time, so a
// file is read once even when several share a modified time.

const zlib = require('node:zlib');
const { Stream } = require('./kit');

const META = { path: '_file_path', modified: '_file_modified_at', row: '_file_row' };
const FORMATS = ['auto', 'csv', 'jsonl', 'json'];

// ------------------------------------------------------------------ CSV

// A CSV parser that takes text in pieces and gives back finished rows (each
// an array of strings). Quoted fields may hold the delimiter, the quote
// (doubled) and line breaks. Lines end with \n, \r\n or \r.
class CsvParser {
  constructor({ delimiter = ',', quote = '"' } = {}) {
    if (!delimiter || delimiter.length !== 1) throw new Error('The CSV delimiter must be one character');
    if (quote && quote.length !== 1) throw new Error('The CSV quote must be one character');
    this.delimiter = delimiter;
    this.quote = quote || null;
    this.field = '';
    this.row = [];
    this.inQuotes = false;
    this.quoteSeen = false; // a quote inside quotes: the end of the field, or the first of a doubled quote
    this.afterCR = false;
    this.started = false; // the current row has any character
  }

  endField() {
    this.row.push(this.field);
    this.field = '';
  }

  endRow(out) {
    this.endField();
    out.push(this.row);
    this.row = [];
    this.started = false;
  }

  push(text) {
    const out = [];
    const { delimiter, quote } = this;
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if (this.afterCR) {
        this.afterCR = false;
        if (c === '\n') continue; // \r\n is one line break
      }
      if (this.inQuotes) {
        if (this.quoteSeen) {
          this.quoteSeen = false;
          if (c === quote) {
            this.field += quote;
            continue;
          }
          this.inQuotes = false;
          // fall through: c is the character after the closing quote
        } else if (c === quote) {
          this.quoteSeen = true;
          continue;
        } else {
          this.field += c;
          continue;
        }
      }
      if (c === quote && this.field === '' && !this.fieldHasText) {
        this.inQuotes = true;
        this.started = true;
        this.fieldHasText = true;
        continue;
      }
      if (c === delimiter) {
        this.endField();
        this.fieldHasText = false;
        this.started = true;
        continue;
      }
      if (c === '\n' || c === '\r') {
        if (c === '\r') this.afterCR = true;
        if (this.started || this.field !== '') this.endRow(out);
        else out.push(null); // an empty line
        this.fieldHasText = false;
        continue;
      }
      this.field += c;
      this.fieldHasText = true;
      this.started = true;
    }
    return out;
  }

  // The last row, when the text did not end with a line break.
  end() {
    if (this.inQuotes && !this.quoteSeen) throw new Error('The file ends inside a quoted field');
    this.inQuotes = false;
    this.quoteSeen = false;
    if (this.started || this.field !== '') {
      const out = [];
      this.endRow(out);
      return out;
    }
    return [];
  }
}

// Column names from a header row: blanks get a name, repeats get a number.
const headerNames = (cells) => {
  const seen = new Map();
  return cells.map((cell, i) => {
    let name = String(cell || '').trim() || `column_${i + 1}`;
    const base = name;
    let n = seen.get(base) || 0;
    while (seen.has(name) && n >= 0) {
      n += 1;
      name = `${base}_${n}`;
    }
    seen.set(base, n);
    seen.set(name, 0);
    return name;
  });
};

// ------------------------------------------------------------------ types

const INTEGER = /^[+-]?(0|[1-9]\d*)$/;
const NUMBER = /^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?$/;
const TIMESTAMPTZ = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)$/;
const BOOLEAN = /^(true|false)$/i;

// A real calendar date and time: Date.parse alone rolls 2026-02-30 over to March.
const validDate = (text) => {
  const [, y, m, d, hh = '0', mm = '0', ss = '0'] = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text) || [];
  if (!y) return false;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) && Number(hh) < 24 && Number(mm) < 60 && Number(ss) < 61;
};

// The kind of one text value: what it could be read as.
const textKind = (text) => {
  if (INTEGER.test(text)) return Number.isSafeInteger(Number(text)) ? 'integer' : 'big_integer';
  if (NUMBER.test(text) && !/^[+-]?0\d/.test(text)) return 'number';
  if (BOOLEAN.test(text)) return 'boolean';
  if (DATE.test(text) && validDate(text)) return 'date';
  if (TIMESTAMPTZ.test(text) && validDate(text)) return 'timestamptz';
  if (TIMESTAMP.test(text) && validDate(text)) return 'timestamp';
  return 'string';
};

// Two kinds seen in one column, as the kind that holds both.
const widen = (a, b) => {
  if (!a) return b;
  if (!b || a === b) return a;
  const pair = new Set([a, b]);
  const numeric = ['integer', 'big_integer', 'number'];
  if ([...pair].every((k) => numeric.includes(k))) return pair.has('number') ? 'number' : 'big_integer';
  if ([...pair].every((k) => ['timestamp', 'timestamptz', 'date'].includes(k))) return pair.has('timestamptz') ? 'timestamptz' : 'timestamp';
  return 'string';
};

// The kind of a value read from JSON.
const jsonKind = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return Number.isSafeInteger(value) ? 'integer' : 'number';
  if (typeof value === 'string') return 'string';
  if (Array.isArray(value)) return 'array';
  return 'object';
};
const widenJson = (a, b) => {
  if (!a) return b;
  if (!b || a === b) return a;
  if ((a === 'integer' && b === 'number') || (a === 'number' && b === 'integer')) return 'number';
  return 'json';
};

const kindSchema = (kind) => {
  switch (kind) {
    case 'integer':
      return { type: ['null', 'integer'] };
    case 'big_integer':
      return { type: ['null', 'integer'], 'x-inlet-type': 'big_integer' };
    case 'number':
      return { type: ['null', 'number'] };
    case 'boolean':
      return { type: ['null', 'boolean'] };
    case 'date':
      return { type: ['null', 'string'], format: 'date' };
    case 'timestamp':
      return { type: ['null', 'string'], format: 'date-time' };
    case 'timestamptz':
      return { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
    case 'object':
      return { type: ['null', 'object'] };
    case 'array':
      return { type: ['null', 'array'] };
    case 'json':
      return { 'x-inlet-type': 'json' };
    default:
      return { type: ['null', 'string'] };
  }
};

// The kind a column was given, back from its JSON Schema (the schema saved
// in the connection's catalog is the one the destination made its table
// from, so values are read to match it).
const schemaKind = (schema) => {
  if (!schema) return 'string';
  const x = schema['x-inlet-type'];
  if (x === 'json') return 'json';
  if (x === 'big_integer') return 'big_integer';
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes('integer')) return 'integer';
  if (types.includes('number')) return 'number';
  if (types.includes('boolean')) return 'boolean';
  if (types.includes('object')) return 'object';
  if (types.includes('array')) return 'array';
  if (schema.format === 'date') return 'date';
  if (schema.format === 'date-time') return x === 'timestamp_with_timezone' ? 'timestamptz' : 'timestamp';
  return 'string';
};

// A CSV cell as the value its column's kind holds. Empty cells are null. A
// cell that does not fit its kind is kept as null and counted, so the sync
// can say how many were left out.
const castText = (text, kind) => {
  if (text === undefined || text === null || text === '') return { value: null };
  const fits = (k) => {
    const got = textKind(text);
    return got === k || widen(got, k) === k;
  };
  switch (kind) {
    case 'integer':
      return INTEGER.test(text) && Number.isSafeInteger(Number(text)) ? { value: Number(text) } : { value: null, bad: true };
    case 'big_integer':
      return INTEGER.test(text) ? { value: text.replace(/^\+/, '') } : { value: null, bad: true };
    case 'number':
      return NUMBER.test(text) ? { value: Number(text) } : { value: null, bad: true };
    case 'boolean':
      return BOOLEAN.test(text) ? { value: text.toLowerCase() === 'true' } : { value: null, bad: true };
    case 'date':
    case 'timestamp':
    case 'timestamptz':
      return fits(kind) ? { value: text } : { value: null, bad: true };
    case 'json':
    case 'object':
    case 'array':
      try {
        return { value: JSON.parse(text) };
      } catch (error) {
        return { value: text };
      }
    default:
      return { value: text };
  }
};

// A JSON value as its column's kind holds it.
const castJson = (value, kind) => {
  if (value === null || value === undefined) return { value: null };
  if (kind === 'json') return { value };
  if (kind === 'string') return { value: typeof value === 'string' ? value : JSON.stringify(value) };
  if (kind === 'object' || kind === 'array') return (kind === 'array') === Array.isArray(value) && typeof value === 'object' ? { value } : { value: null, bad: true };
  if (typeof value === 'string') return castText(value, kind);
  if (kind === 'integer') return Number.isSafeInteger(value) ? { value } : { value: null, bad: true };
  if (kind === 'number') return typeof value === 'number' ? { value } : { value: null, bad: true };
  if (kind === 'boolean') return typeof value === 'boolean' ? { value } : { value: null, bad: true };
  return { value };
};

// ------------------------------------------------------------------ names and patterns

// A glob as a regular expression over a path: * is any run of characters
// but /, ** any run including /, ? one character, {a,b} either.
const globToRegExp = (glob) => {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i += 1;
        if (glob[i + 1] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else out += '.*';
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (c === '{') {
      const close = glob.indexOf('}', i);
      if (close === -1) out += '\\{';
      else {
        out += `(?:${glob
          .slice(i + 1, close)
          .split(',')
          .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
          .join('|')})`;
        i = close;
      }
    } else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
};

const matcher = (patterns) => {
  const list = (Array.isArray(patterns) ? patterns : [patterns]).map((p) => String(p || '').trim()).filter(Boolean);
  const res = list.map(globToRegExp);
  return (relative) => res.some((re) => re.test(relative));
};

const baseName = (p) => String(p).split('/').pop();
const plainName = (p) => baseName(p).replace(/\.gz$/i, '');
const formatOf = (path, format) => {
  if (format && format !== 'auto') return format;
  const name = plainName(path).toLowerCase();
  if (name.endsWith('.jsonl') || name.endsWith('.ndjson')) return 'jsonl';
  if (name.endsWith('.json')) return 'json';
  return 'csv';
};
const delimiterOf = (path, csv) => {
  if (csv && csv.delimiter) return csv.delimiter === '\\t' ? '\t' : csv.delimiter;
  return /\.tsv$/i.test(plainName(path)) ? '\t' : ',';
};
const SUPPORTED = /\.(csv|tsv|txt|jsonl|ndjson|json)(\.gz)?$/i;

// A stream name from a file or group name: letters, digits and underscores.
const streamNameOf = (text) =>
  String(text)
    .replace(/\.gz$/i, '')
    .replace(/\.[a-z]+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'files';

const toIso = (modified) => {
  const d = modified instanceof Date ? modified : new Date(modified);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

// ------------------------------------------------------------------ reading one file

const isGzip = (path, first) => /\.gz$/i.test(path) || (first && first.length > 1 && first[0] === 0x1f && first[1] === 0x8b);

// The text of a file, in pieces, unzipped when it is gzip.
async function* textOf(source, path, encoding = 'utf-8') {
  const iterator = source[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) return;
  const decoder = new TextDecoder(encoding || 'utf-8', { ignoreBOM: false });
  async function* rest() {
    yield first.value;
    for (;;) {
      const next = await iterator.next(); // eslint-disable-line no-await-in-loop
      if (next.done) return;
      yield next.value;
    }
  }
  let chunks = rest();
  if (isGzip(path, Buffer.from(first.value))) {
    const gunzip = zlib.createGunzip();
    const feed = (async () => {
      try {
        for await (const chunk of rest()) {
          if (!gunzip.write(chunk)) await new Promise((r) => gunzip.once('drain', r)); // eslint-disable-line no-await-in-loop
        }
        gunzip.end();
      } catch (error) {
        gunzip.destroy(error);
      }
    })();
    chunks = gunzip;
    feed.catch(() => {});
  }
  for await (const chunk of chunks) {
    const text = decoder.decode(chunk, { stream: true });
    if (text) yield text;
  }
  const tail = decoder.decode();
  if (tail) yield tail;
}

// The rows of one file as objects of text (CSV) or values (JSON), each with
// its row number in the file. `limit` stops after that many rows.
async function* rowsOf(source, file, options = {}) {
  const format = formatOf(file.path, options.format);
  const limit = options.limit || Infinity;
  let count = 0;
  if (format === 'csv') {
    const csv = options.csv || {};
    const parser = new CsvParser({ delimiter: delimiterOf(file.path, csv), quote: csv.quote === undefined ? '"' : csv.quote });
    const skip = csv.skip_rows || 0;
    const header = csv.header !== false;
    let skipped = 0;
    let names = null;
    let line = 0;
    const take = function* take(rows) {
      for (const cells of rows) {
        line += 1;
        if (skipped < skip) {
          skipped += 1;
          continue;
        }
        if (cells === null) continue; // empty line
        if (!names) {
          if (header) {
            names = headerNames(cells);
            continue;
          }
          names = cells.map((_, i) => `column_${i + 1}`);
        }
        while (names.length < cells.length) names.push(`column_${names.length + 1}`);
        const row = {};
        names.forEach((name, i) => {
          row[name] = i < cells.length ? cells[i] : '';
        });
        count += 1;
        yield { row, line: count, names };
      }
    };
    for await (const text of textOf(source, file.path, options.encoding)) {
      for (const item of take(parser.push(text))) {
        yield item;
        if (count >= limit) return;
      }
    }
    for (const item of take(parser.end())) {
      yield item;
      if (count >= limit) return;
    }
    return;
  }
  if (format === 'jsonl') {
    let carry = '';
    let lineNo = 0;
    const parseLine = (text) => {
      lineNo += 1;
      const trimmed = text.trim();
      if (!trimmed) return null;
      let value;
      try {
        value = JSON.parse(trimmed);
      } catch (error) {
        throw new Error(`${file.path} line ${lineNo} is not JSON: ${error.message}`);
      }
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : { value };
    };
    for await (const text of textOf(source, file.path, options.encoding)) {
      const parts = (carry + text).split('\n');
      carry = parts.pop();
      for (const part of parts) {
        const row = parseLine(part);
        if (row) {
          count += 1;
          yield { row, line: count };
          if (count >= limit) return;
        }
      }
    }
    const row = parseLine(carry);
    if (row) yield { row, line: count + 1 };
    return;
  }
  if (format === 'json') {
    let text = '';
    for await (const piece of textOf(source, file.path, options.encoding)) text += piece;
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new Error(`${file.path} is not JSON: ${error.message}`);
    }
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      count += 1;
      yield { row: item !== null && typeof item === 'object' && !Array.isArray(item) ? item : { value: item }, line: count };
      if (count >= limit) return;
    }
    return;
  }
  throw new Error(`Unknown file format ${format}`);
}

// ------------------------------------------------------------------ the stream

// The columns of a group, from the first rows of its newest files.
const sampleColumns = async (provider, group, files, { sampleFiles = 10, sampleRows = 1000 } = {}) => {
  const kinds = new Map();
  const newest = [...files].sort((a, b) => (toIso(b.modified) || '').localeCompare(toIso(a.modified) || '')).slice(0, sampleFiles);
  for (const file of newest) {
    const textual = formatOf(file.path, group.format) === 'csv';
    const source = await provider.open(file.path); // eslint-disable-line no-await-in-loop
    try {
      for await (const { row, names } of rowsOf(source, file, { format: group.format, csv: group.csv, encoding: group.encoding, limit: sampleRows })) {
        for (const name of names || Object.keys(row)) {
          if (!kinds.has(name)) kinds.set(name, { kind: null, textual });
          const value = row[name];
          if (value === undefined || value === null || value === '') continue;
          const entry = kinds.get(name);
          entry.kind = textual ? widen(entry.kind, textKind(String(value))) : widenJson(entry.kind, jsonKind(value));
        }
      }
    } finally {
      if (source && typeof source.destroy === 'function') source.destroy();
    }
  }
  return [...kinds.entries()].map(([name, { kind }]) => ({ name, kind: kind || 'string' }));
};

class FileStream extends Stream {
  // provider: { list, open }; group: { name, patterns, format, csv, encoding, primary_key }
  constructor({ provider, group, columns, namespace }) {
    const properties = {};
    for (const c of columns) if (!Object.values(META).includes(c.name)) properties[c.name] = kindSchema(c.kind);
    properties[META.path] = { type: ['null', 'string'] };
    properties[META.modified] = { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
    properties[META.row] = { type: ['null', 'integer'] };
    const key = String(group.primary_key || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    super({
      name: group.name,
      namespace,
      primaryKey: key.length ? key.map((k) => [k]) : null,
      cursorField: [META.modified],
      sourceDefinedCursor: true,
      jsonSchema: { type: 'object', properties },
      recordsSortedByCursor: false, // a file is saved as read only once all of it is read
    });
    this.provider = provider;
    this.group = group;
    this.kinds = new Map(Object.entries(properties).map(([k, s]) => [k, schemaKind(s)]));
  }

  // Values are read to match the schema the connection's tables were made from.
  useSchema(jsonSchema) {
    if (jsonSchema && jsonSchema.properties) this.kinds = new Map(Object.entries(jsonSchema.properties).map(([k, s]) => [k, schemaKind(s)]));
  }

  async files() {
    const match = matcher(this.group.patterns);
    const all = await this.provider.list();
    return all.filter((f) => match(f.relative || f.path)).sort((a, b) => (toIso(a.modified) || '').localeCompare(toIso(b.modified) || '') || a.path.localeCompare(b.path));
  }

  // One slice per file. Incremental reads skip files read before: older than
  // the cursor, or at the cursor and named in the state.
  async *streamSlices({ syncMode, streamState }) {
    const files = await this.files();
    const from = syncMode === 'incremental' && streamState ? streamState[META.modified] : null;
    const done = new Set((streamState && streamState.files_at_cursor) || []);
    for (const file of files) {
      const modified = toIso(file.modified);
      if (from && modified && (modified < from || (modified === from && done.has(file.path)))) continue;
      yield { path: file.path, relative: file.relative, size: file.size, modified };
    }
  }

  async *readRecords({ streamSlice, logger, signal }) {
    if (!streamSlice) return;
    const file = streamSlice;
    const bad = new Map();
    const textual = formatOf(file.path, this.group.format) === 'csv';
    const source = await this.provider.open(file.path);
    let count = 0;
    try {
      for await (const { row, line } of rowsOf(source, file, { format: this.group.format, csv: this.group.csv, encoding: this.group.encoding })) {
        if (signal && signal.aborted) return;
        const record = {};
        for (const [name, value] of Object.entries(row)) {
          const kind = this.kinds.get(name);
          if (!kind || Object.values(META).includes(name)) continue; // a column not in the catalog
          const cast = textual ? castText(value, kind) : castJson(value, kind);
          if (cast.bad) bad.set(name, (bad.get(name) || 0) + 1);
          record[name] = cast.value;
        }
        record[META.path] = file.path;
        record[META.modified] = file.modified;
        record[META.row] = line;
        count += 1;
        yield record;
      }
    } finally {
      if (source && typeof source.destroy === 'function') source.destroy();
    }
    if (logger) {
      logger.info(`Read ${count} row${count === 1 ? '' : 's'} from ${file.path}`);
      for (const [name, n] of bad) logger.warn(`${file.path}: ${n} value${n === 1 ? '' : 's'} in ${name} did not fit its type (${this.kinds.get(name)}) and were left empty`);
    }
  }

  // The cursor moves at file ends only (see stateAfterSlice).
  getUpdatedState(currentState) {
    return currentState;
  }

  stateAfterSlice(state, slice) {
    if (!slice || !slice.modified) return state;
    const prior = state && state[META.modified];
    if (!prior || slice.modified > prior) return { [META.modified]: slice.modified, files_at_cursor: [slice.path] };
    if (slice.modified === prior) {
      const files = new Set(state.files_at_cursor || []);
      files.add(slice.path);
      return { [META.modified]: prior, files_at_cursor: [...files].sort() };
    }
    return state;
  }
}

// The groups a config names, or one group per supported file when it names none.
const groupsOf = async (provider, groups) => {
  const named = (groups || []).filter((g) => g && (g.name || g.patterns || g.pattern));
  if (named.length) {
    return named.map((g, i) => ({
      ...g,
      name: streamNameOf(g.name || `files_${i + 1}`),
      patterns: Array.isArray(g.patterns) ? g.patterns : [g.pattern || g.patterns || '*'],
      format: FORMATS.includes(g.format) ? g.format : 'auto',
    }));
  }
  const files = await provider.list();
  const seen = new Set();
  const out = [];
  for (const f of files) {
    const rel = f.relative || f.path;
    if (rel.includes('/') || !SUPPORTED.test(rel)) continue;
    let name = streamNameOf(rel);
    while (seen.has(name)) name = `${name}_2`;
    seen.add(name);
    out.push({ name, patterns: [rel.replace(/[*?{}[\]]/g, '?')], format: 'auto' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
};

// The streams of a files source: one per group, with sampled columns.
const fileStreams = async (provider, groups, { namespace, sampleFiles, sampleRows } = {}) => {
  const resolved = await groupsOf(provider, groups);
  const streams = [];
  for (const group of resolved) {
    const match = matcher(group.patterns);
    const files = (await provider.list()).filter((f) => match(f.relative || f.path)); // eslint-disable-line no-await-in-loop
    const columns = files.length ? await sampleColumns(provider, group, files, { sampleFiles, sampleRows }) : []; // eslint-disable-line no-await-in-loop
    streams.push(new FileStream({ provider, group, columns, namespace }));
  }
  return streams;
};

// A provider that lists once per sync and reuses the list, so discovery and
// reading do not walk a large folder or bucket again for each group.
const cachedProvider = (provider) => {
  let listing = null;
  return {
    ...provider,
    list: () => {
      if (!listing) listing = Promise.resolve(provider.list()).catch((error) => {
        listing = null;
        throw error;
      });
      return listing;
    },
    open: (p) => provider.open(p),
  };
};

// The spec fields every files source shares: the file groups and sampling.
const groupsSpec = (order = 10) => ({
  streams: {
    type: 'array',
    title: 'File groups',
    description: 'Each group is one table: the files that match its pattern. With no group, each CSV, TSV, JSON lines or JSON file in the folder is its own table.',
    order,
    default: [],
    items: {
      type: 'object',
      title: 'Group',
      required: ['name', 'pattern'],
      properties: {
        name: { type: 'string', title: 'Table name', order: 0, examples: ['orders'] },
        pattern: { type: 'string', title: 'File pattern', description: 'Relative to the folder. * matches within a folder, ** across folders, {a,b} either.', order: 1, examples: ['orders/*.csv'] },
        format: { type: 'string', title: 'Format', enum: FORMATS, default: 'auto', description: 'auto goes by the file extension.', order: 2 },
        primary_key: { type: 'string', title: 'Key columns', description: 'Columns that identify a row, separated by commas, for keeping the latest row per key.', order: 3 },
        csv: {
          type: 'object',
          title: 'CSV options',
          order: 4,
          properties: {
            delimiter: { type: 'string', title: 'Delimiter', description: 'One character. Empty for comma (tab for .tsv). \\t for tab.', order: 0 },
            header: { type: 'boolean', title: 'First row is the header', default: true, order: 1 },
            skip_rows: { type: 'integer', title: 'Rows to skip before the header', default: 0, minimum: 0, order: 2 },
          },
        },
      },
    },
  },
  sample_rows: { type: 'integer', title: 'Rows sampled per file for the columns', default: 1000, minimum: 10, maximum: 100000, order: order + 1 },
  sample_files: { type: 'integer', title: 'Newest files sampled per group', default: 10, minimum: 1, maximum: 1000, order: order + 2 },
});

module.exports = {
  META,
  CsvParser,
  headerNames,
  textKind,
  widen,
  kindSchema,
  schemaKind,
  castText,
  castJson,
  globToRegExp,
  matcher,
  formatOf,
  streamNameOf,
  rowsOf,
  sampleColumns,
  FileStream,
  groupsOf,
  fileStreams,
  cachedProvider,
  groupsSpec,
};
