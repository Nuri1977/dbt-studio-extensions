// The reader of mongosh-style commands (shell.js): literals only, never
// evaluated.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseScript, parseValue } = require('../shell.js');
const { ObjectId, Long, Decimal128, Int32, BSONRegExp, Timestamp, Binary, MinKey } = require('../vendor/mongodb.js');

test('relaxed JSON: bare and quoted keys, dotted paths, single quotes, trailing commas, comments', () => {
  assert.deepEqual(parseValue("{ a: 1, 'b': \"two\", \"c.d\": [true, false, null,], $gt: -1.5e2, e: .5, /* note */ f: 'it\\'s', // end\n }"), {
    a: 1,
    b: 'two',
    'c.d': [true, false, null],
    $gt: -150,
    e: 0.5,
    f: "it's",
  });
  assert.deepEqual(parseValue('{ address.city: "X" }'), { 'address.city': 'X' });
  assert.equal(parseValue('0x1F'), 31);
  assert.equal(parseValue('"\\u00e9\\n"'), 'é\n');
});

test('the shell helpers make BSON values', () => {
  const doc = parseValue(
    "{ id: ObjectId('65a1b2c3d4e5f60718293a4b'), at: ISODate('2026-01-02T03:04:05Z'), d: new Date('2026-01-02'), n: NumberLong('9007199254740993'), i: NumberInt(5), m: NumberDecimal('12.50'), t: Timestamp(5, 1), u: UUID('9f497b6e-8214-4dbb-8d1f-284b95722e49'), k: MinKey() }",
  );
  assert.ok(doc.id instanceof ObjectId);
  assert.equal(doc.id.toHexString(), '65a1b2c3d4e5f60718293a4b');
  assert.equal(doc.at.toISOString(), '2026-01-02T03:04:05.000Z');
  assert.equal(doc.d.toISOString(), '2026-01-02T00:00:00.000Z');
  assert.ok(doc.n instanceof Long);
  assert.equal(doc.n.toString(), '9007199254740993');
  assert.ok(doc.i instanceof Int32);
  assert.ok(doc.m instanceof Decimal128);
  assert.equal(doc.m.toString(), '12.50');
  assert.ok(doc.t instanceof Timestamp);
  assert.ok(doc.u instanceof Binary);
  assert.ok(doc.k instanceof MinKey);
  // Whole numbers beyond 2^53 stay exact.
  assert.equal(parseValue('9007199254740993').toString(), '9007199254740993');
  assert.ok(parseValue('ISODate()') instanceof Date);
});

test('regular expressions and extended JSON', () => {
  const re = parseValue('/^a[/]b\\/c/gi');
  assert.ok(re instanceof BSONRegExp);
  assert.equal(re.pattern, '^a[/]b\\/c');
  assert.equal(re.options, 'i');
  const doc = parseValue('{ "_id": { "$oid": "65a1b2c3d4e5f60718293a4b" }, "at": { "$date": "2026-01-02T00:00:00Z" }, "n": { "$numberLong": "5" } }');
  assert.ok(doc._id instanceof ObjectId);
  assert.ok(doc.at instanceof Date);
  assert.ok(doc.n instanceof Long);
  // A query operator is not extended JSON.
  assert.deepEqual(parseValue('{ "$gt": 5 }'), { $gt: 5 });
});

test('nothing is evaluated: names, functions, calls and templates are refused', () => {
  assert.throws(() => parseValue('{ a: process.exit(1) }'), /"process" is not a value/);
  assert.throws(() => parseValue('{ a: function () { return 1 } }'), /"function" is not a value/);
  assert.throws(() => parseValue('{ a: require("fs") }'), /"require" is not a value/);
  assert.throws(() => parseValue('`${process.env.HOME}`'), /Template expressions/);
  assert.throws(() => parseValue('{ [k]: 1 }'), /Computed keys/);
  assert.throws(() => parseValue('{ a: 1 + 2 }'), /Expected "," or "}"/);
  assert.throws(() => parseValue('Date.parse("x")'), /Date\.parse is not supported/);
  assert.equal(typeof parseValue('Date.now()'), 'number');
});

test('scripts: statements end at semicolons or line breaks; chains may span lines', () => {
  const statements = parseScript(
    "// orders\nuse shop\nshow collections;\ndb.orders.find({ status: 'paid' })\n  .sort({ total: -1 })\n  .limit(5); db.orders.countDocuments({})\n{ \"ping\": 1 }",
  );
  assert.deepEqual(
    statements.map((s) => s.kind),
    ['use', 'show', 'db', 'db', 'command'],
  );
  assert.deepEqual(statements[0], { kind: 'use', db: 'shop' });
  assert.deepEqual(statements[1], { kind: 'show', what: 'collections' });
  assert.deepEqual(statements[2].steps, [
    { name: 'orders' },
    { call: 'find', args: [{ status: 'paid' }] },
    { call: 'sort', args: [{ total: -1 }] },
    { call: 'limit', args: [5] },
  ]);
  assert.deepEqual(statements[4], { kind: 'command', doc: { ping: 1 } });
  assert.deepEqual(parseScript("db['a b'].find()")[0].steps, [{ name: 'a b' }, { call: 'find', args: [] }]);
});

test('scripts: two commands on one line need a semicolon; SQL gets a pointer to the syntax', () => {
  assert.throws(() => parseScript('db.a.find() db.b.find()'), /Unexpected "d"/);
  assert.throws(() => parseScript('SELECT * FROM t'), /does not run SQL/);
  assert.throws(() => parseScript('orders.find()'), /Expected db\.<collection>/);
  assert.throws(() => parseScript('db.a.find({ a: 1 '), /line 1/);
  assert.deepEqual(parseScript('  \n// nothing\n'), []);
});
