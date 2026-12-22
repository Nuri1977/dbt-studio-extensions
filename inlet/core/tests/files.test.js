'use strict';
// Tests of reading folders of files (lib/files.js) with an in-memory folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');

const files = require('../lib/files');
const { Source } = require('../lib/kit');

const parseAll = (text, options, cut = 3) => {
  // In pieces of `cut` characters, to test rows split across pieces.
  const parser = new files.CsvParser(options);
  const rows = [];
  for (let i = 0; i < text.length; i += cut) rows.push(...parser.push(text.slice(i, i + cut)));
  rows.push(...parser.end());
  return rows;
};

test('CSV: quotes, doubled quotes, line breaks in fields, CRLF and empty lines', () => {
  const text = 'id,name,note\r\n1,"Ada, Countess","said ""hi""\r\nthen left"\r\n\r\n2,Linus,\n3,"",x';
  for (const cut of [1, 2, 3, 7, 1000]) {
    assert.deepEqual(parseAll(text, {}, cut), [
      ['id', 'name', 'note'],
      ['1', 'Ada, Countess', 'said "hi"\r\nthen left'],
      null,
      ['2', 'Linus', ''],
      ['3', '', 'x'],
    ], `pieces of ${cut}`);
  }
  assert.deepEqual(parseAll('a;b\r1;2\r', { delimiter: ';' }), [['a', 'b'], ['1', '2']]);
  assert.throws(() => parseAll('a\n"open', {}), /inside a quoted field/);
  assert.deepEqual(files.headerNames(['id', '', 'id', 'id']), ['id', 'column_2', 'id_1', 'id_2']);
});

test('types are found from text, leading zeros stay text', () => {
  const k = files.textKind;
  assert.equal(k('42'), 'integer');
  assert.equal(k('9007199254740993'), 'big_integer');
  assert.equal(k('3.25'), 'number');
  assert.equal(k('1e3'), 'number');
  assert.equal(k('007'), 'string', 'a code like 007 keeps its zeros');
  assert.equal(k('TRUE'), 'boolean');
  assert.equal(k('2026-02-30'), 'string', 'not a real date');
  assert.equal(k('2026-02-03'), 'date');
  assert.equal(k('2026-02-03 10:00:00'), 'timestamp');
  assert.equal(k('2026-02-03T10:00:00.5+02:00'), 'timestamptz');
  assert.equal(files.widen('integer', 'number'), 'number');
  assert.equal(files.widen('date', 'timestamp'), 'timestamp');
  assert.equal(files.widen('integer', 'date'), 'string');
  assert.deepEqual(files.castText('x', 'integer'), { value: null, bad: true });
  assert.deepEqual(files.castText('true', 'boolean'), { value: true });
  assert.deepEqual(files.castText('', 'string'), { value: null });
});

test('file patterns', () => {
  const m = (p, f) => files.matcher(p)(f);
  assert.ok(m('*.csv', 'a.csv'));
  assert.ok(!m('*.csv', 'in/a.csv'), '* stays in one folder');
  assert.ok(m('**/*.csv', 'a.csv'));
  assert.ok(m('**/*.csv', 'in/2026/a.csv'));
  assert.ok(m('orders_????.{csv,csv.gz}', 'orders_2026.csv.gz'));
  assert.ok(!m('orders_????.{csv,csv.gz}', 'orders_26.csv'));
  assert.ok(m('a+b (1).csv', 'a+b (1).csv'), 'regex characters are literal');
  assert.equal(files.streamNameOf('Sales Report-2026.csv.gz'), 'sales_report_2026');
});

// A folder in memory. Each file: { path, modified, text, gzip }.
const memoryProvider = (list) => ({
  list: async () => list.map((f) => ({ path: `/data/${f.path}`, relative: f.path, size: f.text.length, modified: f.modified })),
  open: async (p) => {
    const f = list.find((x) => `/data/${x.path}` === p);
    const body = f.gzip ? zlib.gzipSync(Buffer.from(f.text)) : Buffer.from(f.text);
    // Small chunks, to read across chunk ends.
    const chunks = [];
    for (let i = 0; i < body.length; i += 5) chunks.push(body.subarray(i, i + 5));
    return Readable.from(chunks);
  },
});

class MemorySource extends Source {
  constructor(provider) {
    super({ type: 'source-memory-files' });
    this.provider = provider;
  }

  spec() {
    return { connectionSpecification: { type: 'object', properties: files.groupsSpec() } };
  }

  async checkConnection() {
    return [true];
  }

  async streams(config) {
    return files.fileStreams(this.provider, config.streams, { namespace: 'data' });
  }
}

const collect = async (source, config, catalog, state) => {
  const out = { records: [], states: [], logs: [] };
  for await (const msg of source.read(config, catalog, state)) {
    if (msg.type === 'RECORD') out.records.push(msg.record.data);
    if (msg.type === 'STATE') out.states.push(msg.state.stream.streamState);
    if (msg.type === 'LOG') out.logs.push(msg.log.message);
  }
  return out;
};

test('one table per file by default; columns from a sample; gzip and BOM', async () => {
  const folder = [
    { path: 'customers.csv', modified: '2026-03-01T10:00:00Z', text: '\uFEFFid,name,joined,score,zip\n1,Ada,2026-01-02,9.5,007\n2,Linus,2026-02-03,,10115\n' },
    { path: 'events.jsonl.gz', modified: '2026-03-01T10:00:00Z', gzip: true, text: '{"id":1,"kind":"view","props":{"page":"/"}}\n{"id":2,"kind":"buy","props":{"total":3.5},"tags":["a"]}\n' },
    { path: 'notes.txt', modified: '2026-03-01T10:00:00Z', text: 'just,two\n1,2\n' },
    { path: 'old/skip.csv', modified: '2026-03-01T10:00:00Z', text: 'a\n1\n' },
  ];
  const source = new MemorySource(memoryProvider(folder));
  const catalog = await source.discover({});
  assert.deepEqual(catalog.streams.map((s) => s.name), ['customers', 'events', 'notes'], 'files in sub-folders need a pattern');
  const c = catalog.streams.find((s) => s.name === 'customers');
  assert.deepEqual(Object.keys(c.jsonSchema.properties), ['id', 'name', 'joined', 'score', 'zip', '_file_path', '_file_modified_at', '_file_row']);
  assert.deepEqual(c.jsonSchema.properties.id.type, ['null', 'integer']);
  assert.equal(c.jsonSchema.properties.joined.format, 'date');
  assert.deepEqual(c.jsonSchema.properties.score.type, ['null', 'number']);
  assert.deepEqual(c.jsonSchema.properties.zip.type, ['null', 'string']);
  assert.equal(c.sourceDefinedCursor, true);
  assert.deepEqual(c.defaultCursorField, ['_file_modified_at']);
  const e = catalog.streams.find((s) => s.name === 'events');
  assert.deepEqual(e.jsonSchema.properties.props.type, ['null', 'object']);
  assert.deepEqual(e.jsonSchema.properties.tags.type, ['null', 'array']);

  const configured = { streams: [{ stream: c, syncMode: 'full_refresh', destinationSyncMode: 'overwrite' }, { stream: e, syncMode: 'full_refresh', destinationSyncMode: 'overwrite' }] };
  const out = await collect(source, {}, configured, {});
  assert.deepEqual(out.records[0], { id: 1, name: 'Ada', joined: '2026-01-02', score: 9.5, zip: '007', _file_path: '/data/customers.csv', _file_modified_at: '2026-03-01T10:00:00.000Z', _file_row: 1 });
  assert.equal(out.records[1].score, null);
  assert.deepEqual(out.records[3].props, { total: 3.5 });
  assert.deepEqual(out.records[3].tags, ['a']);
});

test('a group of files read incrementally by modified time, once each, with values to match the catalog', async () => {
  const folder = [
    { path: 'in/orders_1.csv', modified: '2026-03-01T10:00:00Z', text: 'order_id,total\n1,10\n2,20\n' },
    { path: 'in/orders_2.csv', modified: '2026-03-01T10:00:00Z', text: 'order_id,total\n3,30\n' },
    { path: 'in/other.csv', modified: '2026-03-01T10:00:00Z', text: 'x\n1\n' },
  ];
  const source = new MemorySource(memoryProvider(folder));
  const config = { streams: [{ name: 'Orders', pattern: 'in/orders_*.csv', primary_key: 'order_id' }] };
  const catalog = await source.discover(config);
  assert.equal(catalog.streams.length, 1);
  const s = catalog.streams[0];
  assert.equal(s.name, 'orders');
  assert.deepEqual(s.sourceDefinedPrimaryKey, [['order_id']]);
  const configured = { streams: [{ stream: s, syncMode: 'incremental', destinationSyncMode: 'append_dedup', primaryKey: [['order_id']] }] };

  const first = await collect(source, config, configured, {});
  assert.deepEqual(first.records.map((r) => r.order_id), [1, 2, 3]);
  const state = first.states[first.states.length - 1];
  assert.deepEqual(state, { _file_modified_at: '2026-03-01T10:00:00.000Z', files_at_cursor: ['/data/in/orders_1.csv', '/data/in/orders_2.csv'] });

  const again = await collect(source, config, configured, { 'data.orders': state });
  assert.equal(again.records.length, 0, 'files read before are not read again');

  // A new file at the same time, a changed file later, and a value that does not fit.
  folder.push({ path: 'in/orders_3.csv', modified: '2026-03-01T10:00:00Z', text: 'order_id,total\n4,40\n' });
  folder[0].modified = '2026-03-02T08:00:00Z';
  folder[0].text = 'order_id,total,extra\n1,11,new\n2,n/a,new\n';
  const next = await collect(source, config, configured, { 'data.orders': state });
  assert.deepEqual(next.records.map((r) => `${r.order_id}:${r.total}`), ['4:40', '1:11', '2:null']);
  assert.ok(!('extra' in next.records[1]), 'a column not in the catalog is left out until the streams are discovered again');
  assert.match(next.logs.join('\n'), /1 value in total did not fit its type \(integer\)/);
  assert.deepEqual(next.states[next.states.length - 1], { _file_modified_at: '2026-03-02T08:00:00.000Z', files_at_cursor: ['/data/in/orders_1.csv'] });
});

test('CSV options: delimiter, no header, rows to skip', async () => {
  const folder = [{ path: 'export.txt', modified: '2026-03-01T10:00:00Z', text: 'Report of March\n\n1|Ada\n2|Linus\n' }];
  const source = new MemorySource(memoryProvider(folder));
  const config = { streams: [{ name: 'people', pattern: '*.txt', format: 'csv', csv: { delimiter: '|', header: false, skip_rows: 1 } }] };
  const catalog = await source.discover(config);
  const out = await collect(source, config, { streams: [{ stream: catalog.streams[0], syncMode: 'full_refresh', destinationSyncMode: 'overwrite' }] }, {});
  assert.deepEqual(out.records.map((r) => [r.column_1, r.column_2]), [[1, 'Ada'], [2, 'Linus']]);
});
