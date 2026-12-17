// Live tests against a real OrientDB. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless ORIENTDB_HOST
// is set and the server answers. Signs in with ORIENTDB_USER (root by
// default) and ORIENTDB_PASSWORD; the user must be a server user (the checks
// create the database and list the server's connections for Stop).
// ORIENTDB_DATABASE names the database for the checks (studio_live by
// default); it is created when missing and dropped again at the end when the
// checks created it. ORIENTDB_TLS=1 connects with https, ORIENTDB_TRUST_CERT=1
// accepts a self-signed certificate. ORIENTDB_BINARY_PORT (2424 here) adds a
// check of the message for the binary port.
//
// The check data lives in classes of its own (live_customer, live_product,
// the edge class live_bought, live_note and live_numbers), all dropped at the
// end, so a demo database is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');
const { internals } = require('../main.js');

const e = env('ORIENTDB');
const database = e.text('DATABASE', 'studio_live');
const conn = {
  type: 'orientdb',
  name: 'live',
  host: e.text('HOST'),
  port: e.number('PORT', 2480),
  ssl: e.flag('TLS'),
  trustServerCertificate: e.flag('TRUST_CERT'),
  username: e.text('USER', 'root'),
  password: e.text('PASSWORD', ''),
  database,
  showSystemClasses: false,
};
const ready = async () => Boolean(conn.host) && reachable(conn.host, conn.port);
let created = false;

const CLASSES = ['live_bought', 'live_customer', 'live_product', 'live_note', 'live_numbers'];
const dropAll = () => internals.query(conn, CLASSES.map((name) => `DROP CLASS ${name} IF EXISTS UNSAFE`).join(';\n'), {});

// About 25 seconds of work on 4,000 records: long enough to be running when
// Stop is pressed.
const SLOW = 'SELECT count(*) AS n FROM live_numbers LET $x = (SELECT count(*) AS c FROM live_numbers WHERE v > $parent.$current.v) WHERE $x[0].c > -1';

test('OrientDB live: the check database is there (created over the REST API when missing)', async (t) => {
  if (!(await ready())) return t.skip('ORIENTDB_HOST is not set or not reachable');
  const names = await internals.listDatabases(conn);
  if (!names.includes(database)) {
    await internals.call(conn, 'POST', `/database/${encodeURIComponent(database)}/plocal`);
    created = true;
  }
  const dropped = await dropAll();
  assert.equal(dropped.success, true, dropped.error);
  return undefined;
});

test.after(async () => {
  if (!(await ready())) return;
  if (created) await internals.call(conn, 'DELETE', `/database/${encodeURIComponent(database)}`).catch(() => {});
  else await dropAll();
});

const numbers = Array.from({ length: 4000 }, (_v, i) => `(${i})`).join(',');

suite({
  name: 'OrientDB',
  prefix: 'ORIENTDB',
  type: 'orientdb',
  dir: path.join(__dirname, '..'),
  conn: () => conn,
  setup: [
    `CREATE CLASS live_customer EXTENDS V;
     CREATE PROPERTY live_customer.id INTEGER;
     CREATE PROPERTY live_customer.name STRING (MANDATORY TRUE, NOTNULL TRUE);
     CREATE PROPERTY live_customer.since DATE;
     CREATE PROPERTY live_customer.score LONG;
     CREATE INDEX live_customer.id UNIQUE;
     CREATE CLASS live_product EXTENDS V;
     CREATE PROPERTY live_product.sku STRING;
     CREATE PROPERTY live_product.title STRING;
     CREATE PROPERTY live_product.price DECIMAL;
     CREATE CLASS live_bought EXTENDS E;
     CREATE PROPERTY live_bought.qty INTEGER;
     CREATE CLASS live_note;
     CREATE PROPERTY live_note.note STRING;
     CREATE CLASS live_numbers`,
    `INSERT INTO live_customer SET id = 1, name = 'ada', city = 'London', since = date('2021-03-04', 'yyyy-MM-dd'), score = 9007199254740993, tags = ['new', 'vip'], active = true;
     INSERT INTO live_customer SET id = 2, name = 'linus', active = false;
     INSERT INTO live_product SET sku = 'P-1', title = 'Keyboard', price = 49.9;
     INSERT INTO live_product SET sku = 'P-2', title = 'Monitor', price = 199;
     CREATE EDGE live_bought FROM (SELECT FROM live_customer WHERE id = 1) TO (SELECT FROM live_product WHERE sku = 'P-1') SET qty = 2;
     CREATE EDGE live_bought FROM (SELECT FROM live_customer WHERE id = 2) TO (SELECT FROM live_product WHERE sku = 'P-2') SET qty = 1;
     INSERT INTO live_note SET note = 'first', extra = { 'by': 'studio' }, ref = (SELECT FROM live_customer WHERE id = 2)`,
    `INSERT INTO live_numbers (v) VALUES ${numbers}`,
  ],
  ignoreSetupErrors: false,
  checkSql:
    "SELECT id, name, city, since, score, tags, out('live_bought').title AS bought, out('live_bought').size() AS bought_count, active, @rid AS rid " +
    'FROM live_customer ORDER BY id',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'name', 'city', 'since', 'score', 'tags', 'bought', 'bought_count', 'active', 'rid']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['INTEGER', 'STRING', 'STRING', 'STRING', 'LONG', 'EMBEDDEDLIST', 'EMBEDDEDLIST', 'INTEGER', 'BOOLEAN', 'LINK']);
    const { rid, ...first } = rows[0];
    assert.match(rid, /^#\d+:\d+$/);
    assert.deepEqual(first, {
      id: 1, name: 'ada', city: 'London', since: '2021-03-04 00:00:00', score: '9007199254740993', tags: '["new","vip"]', bought: '["Keyboard"]', bought_count: 1, active: true,
    });
    assert.deepEqual([rows[1].city, rows[1].tags, rows[1].bought], [null, null, '["Monitor"]']);
  },
  notebookSql: 'SELECT id FROM live_customer ORDER BY id',
  expectNotebook: (rows) => assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]),
  badSql: 'SELEC id FROM live_customer',
  table: { schema: database, name: 'live_customer' },
  pickers: [
    {
      channel: 'orientdb:list-databases',
      expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)),
    },
  ],
  teardown: [],
  dbt: false,
  extra: ({ it, run, def, ext, notebook }) => {
    it('Server info (the form\'s button): version, database and its classes in one line', async () => {
      const answer = await ext.invoke('orientdb:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.info.version, /^\d+\.\d+/);
      assert.equal(answer.info.database, database);
      // The counts are known when the checks made the database themselves.
      const classes = created ? '2 vertex classes, 1 edge class, 2 document classes' : '\\d+ vertex class(es)?, \\d+ edge class(es)?, \\d+ document class(es)?';
      assert.match(answer.info.summary, new RegExp(`^OrientDB \\d+\\.\\d+.* · database ${database} · ${classes}$`));
      const server = await ext.invoke('orientdb:server-info', { ...conn, database: '' });
      assert.match(server.info.summary, /^OrientDB \d+\.\d+\S* · \d+ databases?$/);
    });

    it('whole records: @rid, @version, @class and OrientDB\'s own types (DATETIME, LONG, LINKBAG, DECIMAL, LINK)', async () => {
      const customers = await run('SELECT FROM live_customer WHERE id = 1');
      assert.equal(customers.success, true, customers.error);
      const types = Object.fromEntries(customers.fields.map((f) => [f.name, f.dataTypeName]));
      assert.deepEqual([types['@rid'], types['@class'], types.since, types.score, types.out_live_bought], ['RID', 'STRING', 'DATETIME', 'LONG', 'LINKBAG']);
      assert.equal(customers.data[0]['@class'], 'live_customer');
      const products = await run('SELECT FROM live_product ORDER BY sku');
      assert.equal(products.fields.find((f) => f.name === 'price').dataTypeName, 'DECIMAL');
      const edges = await run('SELECT FROM live_bought ORDER BY qty');
      assert.deepEqual(edges.fields.filter((f) => ['out', 'in'].includes(f.name)).map((f) => f.dataTypeName), ['LINK', 'LINK']);
      const note = await run('SELECT extra FROM live_note');
      assert.deepEqual(note.data, [{ extra: '{"by":"studio"}' }]);
    });

    it('graph queries: MATCH, TRAVERSE, expand(out()), shortestPath', async () => {
      const match = await run('MATCH {class: live_customer, as: c}-live_bought->{class: live_product, as: p} RETURN c.name AS customer, p.title AS product ORDER BY customer');
      assert.deepEqual(match.data, [{ customer: 'ada', product: 'Keyboard' }, { customer: 'linus', product: 'Monitor' }]);
      const expand = await run("SELECT expand(out('live_bought')) FROM live_customer WHERE id = 2");
      assert.equal(expand.data[0].title, 'Monitor');
      const traverse = await run('SELECT @class AS kind FROM (TRAVERSE out(), outE() FROM (SELECT FROM live_customer WHERE id = 1)) ORDER BY kind');
      assert.deepEqual(traverse.data.map((row) => row.kind), ['live_bought', 'live_customer', 'live_product']);
      const pathRows = await run("SELECT shortestPath((SELECT FROM live_customer WHERE id = 1), (SELECT FROM live_product WHERE sku = 'P-1')) AS path");
      assert.equal(JSON.parse(pathRows.data[0].path).length, 2);
    });

    it('notebook cap: the cap is the request\'s limit; the editor reads past 1,000 rows', async () => {
      const capped = await run(notebook('SELECT v FROM live_numbers ORDER BY v', 3));
      assert.deepEqual(capped.data, [{ v: 0 }, { v: 1 }, { v: 2 }]);
      const match = await run(notebook('MATCH {class: live_numbers, as: n, where: (v < 100)} RETURN n.v AS v', 5));
      assert.equal(match.rowCount, 5);
      const all = await run('SELECT v FROM live_numbers');
      assert.equal(all.rowCount, 4000);
    });

    it('several statements run as one SQL script (LET, BEGIN / COMMIT); the last result is shown; writes answer with what they did', async () => {
      const script = await run("LET $c = SELECT FROM live_customer WHERE id = 2;\nSELECT name FROM live_customer WHERE @rid = $c[0].@rid");
      assert.deepEqual(script.data, [{ name: 'linus' }]);
      const tx = await run("BEGIN;\nINSERT INTO live_note SET note = 'tx';\nCOMMIT;\nSELECT count(*) AS n FROM live_note");
      assert.deepEqual(tx.data, [{ n: 2 }]);
      const updated = await run("UPDATE live_note SET note = 'tx2' WHERE note = 'tx'");
      assert.deepEqual(updated.data, [{ count: 1 }]);
      const removed = await run("DELETE FROM live_note WHERE note = 'tx2'");
      assert.deepEqual(removed.data, [{ count: 1 }]);
      const ordered = await run('SELECT name FROM live_customer ORDER BY id DESC');
      assert.deepEqual(ordered.data, [{ name: 'linus' }, { name: 'ada' }]);
      const commented = await run('SELECT count(*) AS n -- how many\nFROM live_customer');
      assert.deepEqual(commented.data, [{ n: 2 }]);
    });

    it('the Data tree: vertex, edge and document classes; declared and sampled properties; edge links as references', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === database && t.name === name);
      assert.ok(!tables.some((t) => ['V', 'E', 'OUser', 'ORole'].includes(t.name)), 'system classes are shown');
      const customer = find('live_customer');
      const byName = Object.fromEntries(customer.columns.map((c) => [c.name, c]));
      assert.equal(byName['@rid'].primaryKey, true);
      assert.equal(byName['@rid'].typeName, 'RID (vertex class, extends V)');
      assert.equal(byName.id.typeName, 'INTEGER (unique)');
      assert.equal(byName.name.nullable, false);
      assert.equal(byName.score.typeName, 'LONG');
      assert.equal(byName.city.typeName, 'STRING (schema-less)');
      assert.equal(byName.tags.typeName, 'EMBEDDEDLIST (schema-less)');
      assert.equal(byName.out_live_bought.typeName, 'LINKBAG (outgoing live_bought edges)');
      assert.equal(customer.rowCount, 2);
      const bought = find('live_bought');
      const out = bought.columns.find((c) => c.name === 'out');
      assert.equal(out.typeName, 'LINK (edge from: live_customer)');
      assert.equal(out.foreignKeys[0].primaryTableName, 'live_customer');
      assert.equal(bought.columns.find((c) => c.name === 'in').foreignKeys[0].primaryTableName, 'live_product');
      const note = find('live_note');
      assert.equal(note.columns[0].typeName, 'RID (document class)');
      const ref = note.columns.find((c) => c.name === 'ref');
      assert.equal(ref.typeName, 'LINKLIST (schema-less)');
      assert.equal(ref.foreignKeys[0].primaryTableName, 'live_customer');
      const all = await def.extractSchema({ ...conn, showSystemClasses: true });
      assert.ok(all.tables.some((t) => t.schema === database && t.name === 'OUser'));
      assert.ok(all.tables.some((t) => t.schema === database && t.name === 'V'));
    });

    it('the Data tree menu: rows, counts, distinct values, count by value and the insert template run in the class\'s database', async () => {
      const rows = await run(`SELECT *\nFROM ${database}.live_customer\nLIMIT 100;`);
      assert.equal(rows.success, true, rows.error);
      assert.equal(rows.rowCount, 2);
      assert.deepEqual((await run(`SELECT COUNT(*) AS total_rows\nFROM \`${database}\`.\`live_bought\`;`)).data, [{ total_rows: 2 }]);
      assert.deepEqual((await run(`SELECT DISTINCT qty\nFROM ${database}.live_bought\nLIMIT 100;`)).rowCount, 2);
      const byQty = await run(`SELECT\n  qty,\n  COUNT(*) AS total_rows\nFROM ${database}.live_bought\nGROUP BY qty\nORDER BY total_rows DESC;`);
      assert.equal(byQty.rowCount, 2);
      const insert = await run(`INSERT INTO ${database}.live_note (note)\nVALUES (\n  'from the tree' -- note\n);`);
      assert.equal(insert.success, true, insert.error);
      assert.equal(insert.data[0].note, 'from the tree');
      await run("DELETE FROM live_note WHERE note = 'from the tree'");
    });

    it('with no Database set: every database in the Data tree; <database>.<class> runs there; a bare class name asks for a database', async () => {
      const open = { ...conn, database: '' };
      assert.equal(await def.test(open), true);
      const { tables } = await def.extractSchema(open);
      assert.ok(tables.some((t) => t.schema === database && t.name === 'live_customer'));
      assert.deepEqual((await def.query(open, `SELECT count(*) AS n FROM ${database}.live_customer`, {})).data, [{ n: 2 }]);
      const bare = await def.query(open, 'SELECT FROM live_customer', {});
      assert.match(bare.error, /^Pick a Database/);
    });

    it('Stop answers "Query cancelled" and interrupts the command on the server', async () => {
      const running = () => internals.call(conn, 'GET', '/server').then((server) => server.connections.filter((item) => String(item.commandDetail).includes('FROM live_numbers LET')));
      let cancel;
      const started = Date.now();
      const pending = def.query(conn, SLOW, { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal((await running()).length, 1, 'the query is not running on the server');
      await cancel();
      assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'Stop took too long');
      let left = await running();
      for (let tries = 0; tries < 10 && left.length; tries += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 300));
        // eslint-disable-next-line no-await-in-loop
        left = await running();
      }
      assert.deepEqual(left, [], 'the query still runs on the server');
      assert.deepEqual((await run('SELECT count(*) AS n FROM live_customer')).data, [{ n: 2 }]);
    });

    it('a database user (role reader) signs in, reads, is told plainly what it may not do, and Stop still answers', async () => {
      await run("DELETE FROM OUser WHERE name = 'live_reader'");
      const made = await run("CREATE USER live_reader IDENTIFIED BY 'Reader-live1' ROLE reader");
      assert.equal(made.success, true, made.error);
      try {
        const reader = { ...conn, username: 'live_reader', password: 'Reader-live1' };
        assert.equal(await def.test(reader), true);
        assert.deepEqual((await def.query(reader, 'SELECT count(*) AS n FROM live_customer', {})).data, [{ n: 2 }]);
        const denied = await def.query(reader, "INSERT INTO live_note SET note = 'no'", {});
        assert.match(denied.error, /^User 'live_reader' does not have permission to execute the operation 'Create'/);
        let cancel;
        const pending = def.query(reader, 'SELECT count(*) AS n FROM live_numbers WHERE v > 0', { onCancelable: (fn) => { cancel = fn; } });
        await cancel();
        const stopped = await pending;
        assert.ok(stopped.error === 'Query cancelled' || stopped.success, JSON.stringify(stopped));
        await assert.rejects(def.test({ ...reader, database: '' }), /must be a server user/);
      } finally {
        await run("DROP USER live_reader");
      }
    });

    it('a missing class, a wrong password, a missing database and the binary port read plainly', async () => {
      const missing = await run('SELECT FROM live_nope');
      assert.equal(missing.success, false);
      assert.match(missing.error, /^Class not found: live_nope/);
      assert.doesNotMatch(missing.error, /rosetta-studio|DB name=|com\.orientechnologies/);
      const parse = await run('SELEC id FROM live_customer');
      assert.match(parse.error, /^Error parsing query:/);
      assert.doesNotMatch(parse.error, /rosetta-studio|Was expecting one of/);
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in to database/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_nope' }), /There is no database studio_live_nope on this server/);
      const binary = e.number('BINARY_PORT', 0);
      if (binary) await assert.rejects(def.test({ ...conn, port: binary }), /does not answer HTTP/);
    });
  },
});
