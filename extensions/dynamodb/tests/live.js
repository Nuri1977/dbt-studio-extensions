// Live tests against DynamoDB Local (the amazon/dynamodb-local Docker image)
// or a DynamoDB endpoint you point them at. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless DYNAMODB_HOST
// is set and the endpoint answers. Real AWS was not tested; to try it, set
// DYNAMODB_HOST=dynamodb.<region>.amazonaws.com, DYNAMODB_PORT=443,
// DYNAMODB_SSL=1, DYNAMODB_REGION and keys you mean to use (the tests
// create and delete two small tables).
//
// PartiQL cannot create or drop tables, so the check tables are made and
// dropped with the extension's own API call (CreateTable, BatchWriteItem,
// DeleteTable) before and after the suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const main = require('../main.js');

const m = main.internals;
const e = env('DYNAMODB');
const host = e.text('HOST');
const port = e.number('PORT', 8000);
const table = 'live_orders';
const big = 'live_big';

const connOf = (vars) => ({
  type: 'dynamodb',
  name: 'live',
  region: vars.text('REGION', 'us-east-1'),
  endpoint: vars.text('ENDPOINT', `${vars.flag('SSL') ? 'https' : 'http'}://${vars.text('HOST')}:${vars.number('PORT', 8000)}`),
  accessKeyId: vars.text('ACCESS_KEY_ID', 'studiolive'),
  secretAccessKey: vars.text('SECRET_ACCESS_KEY', 'studiolive'),
  sessionToken: vars.text('SESSION_TOKEN', ''),
});

const conn = connOf(e);
let ready = null;
const up = async () => {
  if (ready === null) ready = Boolean(host) && (await reachable(host, port));
  return ready;
};

const dropTables = async () => {
  for (const name of [table, big]) {
    await m.call(conn, 'DeleteTable', { TableName: name }).catch(() => {});
  }
};

const waitActive = async (name) => {
  for (let i = 0; i < 60; i += 1) {
    const answer = await m.call(conn, 'DescribeTable', { TableName: name });
    const indexes = answer.Table.GlobalSecondaryIndexes || [];
    if (answer.Table.TableStatus === 'ACTIVE' && indexes.every((index) => index.IndexStatus === 'ACTIVE')) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${name} did not become ACTIVE`);
};

test.before(async () => {
  if (!(await up())) return;
  await dropTables();
  await m.call(conn, 'CreateTable', {
    TableName: table,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [
      { AttributeName: 'id', AttributeType: 'N' },
      { AttributeName: 'customer', AttributeType: 'S' },
      { AttributeName: 'ordered', AttributeType: 'S' },
    ],
    KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
    GlobalSecondaryIndexes: [
      {
        IndexName: 'by_customer',
        KeySchema: [{ AttributeName: 'customer', KeyType: 'HASH' }, { AttributeName: 'ordered', KeyType: 'RANGE' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  });
  await m.call(conn, 'CreateTable', {
    TableName: big,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'n', AttributeType: 'N' }],
    KeySchema: [{ AttributeName: 'n', KeyType: 'HASH' }],
  });
  await waitActive(table);
  await waitActive(big);
  // About 3 MB, so a full read takes several 1 MB pages.
  const filler = 'x'.repeat(1000);
  for (let start = 0; start < 3000; start += 25) {
    const requests = Array.from({ length: 25 }, (_, i) => ({ PutRequest: { Item: { n: { N: String(start + i) }, filler: { S: filler } } } }));
    await m.call(conn, 'BatchWriteItem', { RequestItems: { [big]: requests } });
  }
});

test.after(async () => {
  if (await up()) await dropTables();
});

suite({
  name: 'DynamoDB',
  prefix: 'DYNAMODB',
  dir: path.join(__dirname, '..'),
  conn: connOf,
  setup: [
    `INSERT INTO "${table}" VALUE {'id': 1, 'customer': 'ada', 'amount': 12.5, 'ordered': '2026-01-02', 'tags': ['new', 'web'], 'address': {'city': 'London'}}`,
    `INSERT INTO "${table}" VALUE {'id': 9007199254740993, 'customer': 'linus', 'amount': 7.25, 'ordered': '2026-02-03', 'vip': true}`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM "${table}"`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['number', 'string', 'number', 'string']);
    const byName = Object.fromEntries(rows.map((row) => [row.customer, row]));
    assert.deepEqual(byName.ada, { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02' });
    assert.equal(byName.linus.id, '9007199254740993');
  },
  notebookSql: `SELECT * FROM "${table}"`,
  expectNotebook: (rows) => {
    assert.equal(rows.length, 2);
    const ada = rows.find((row) => row.customer === 'ada');
    assert.equal(ada.tags, '["new","web"]');
    assert.equal(ada.address, '{"city":"London"}');
    assert.equal(ada.vip, null);
    assert.equal(Object.keys(ada)[0], 'id', 'the key comes first');
  },
  badSql: 'SELECT * FROM "studio_live_no_such_table_x"',
  table: { name: table },
  pickers: [{ channel: 'dynamodb:list-tables', expect: (items) => assert.ok(hasItem(items, table), JSON.stringify(items)) }],
  dbt: false,
  extra: ({ it, run, def, notebook }) => {
    it('a bad statement and a missing table read plainly', async () => {
      const bad = await run(`SELEC * FROM "${table}"`);
      assert.equal(bad.success, false);
      assert.match(bad.error, /^ValidationException: Statement wasn't well formed/);
      const missing = await run('SELECT * FROM "studio_live_no_such_table_x"');
      assert.match(missing.error, /^Not found: /);
    });

    it('the Data tree: key schema, the GSI as a view, sampled attributes', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.name === table);
      assert.equal(orders.schema, `DynamoDB ${host}:${port}`);
      assert.deepEqual(orders.columns.slice(0, 3).map((c) => [c.name, c.typeName, c.primaryKey]), [
        ['id', 'number · partition key', true],
        ['customer', 'string · GSI by_customer partition key', false],
        ['ordered', 'string · GSI by_customer sort key', false],
      ]);
      assert.ok(orders.columns.some((c) => c.name === 'tags' && c.typeName === 'list'));
      assert.ok(orders.columns.some((c) => c.name === 'address' && c.typeName === 'map'));
      const view = tables.find((t) => t.name === `${table} (GSI by_customer)`);
      assert.equal(view && view.type, 'VIEW');
      assert.deepEqual(view.columns.slice(0, 3).map((c) => c.name), ['customer', 'ordered', 'id']);
    });

    it('reads the GSI with PartiQL, also as Studio writes it from the Data tree', async () => {
      const direct = await run(`SELECT id, amount FROM "${table}"."by_customer" WHERE customer = 'ada'`);
      assert.equal(direct.success, true, direct.error);
      assert.deepEqual(direct.data, [{ id: 1, amount: 12.5 }]);
      const generated = await run(`SELECT *\nFROM "DynamoDB ${host}:${port}"."${table} (GSI by_customer)"\nLIMIT 1;`);
      assert.equal(generated.success, true, generated.error);
      assert.equal(generated.data.length, 1);
      assert.deepEqual(Object.keys(generated.data[0]).slice(0, 3), ['customer', 'ordered', 'id']);
    });

    it('updates and deletes with PartiQL', async () => {
      const update = await run(`UPDATE "${table}" SET amount = 13 WHERE id = 1`);
      assert.equal(update.success, true, update.error);
      const after = await run(`SELECT amount FROM "${table}" WHERE id = 1`);
      assert.deepEqual(after.data, [{ amount: 13 }]);
      await run(`INSERT INTO "${table}" VALUE {'id': 3, 'customer': 'tmp', 'ordered': '2026-03-01'}`);
      const removed = await run(`DELETE FROM "${table}" WHERE id = 3`);
      assert.equal(removed.success, true, removed.error);
      const count = await run(`SELECT id FROM "${table}"`);
      assert.equal(count.data.length, 2);
    });

    it('pages with NextToken up to the row cap', async () => {
      const all = await run(`SELECT n FROM "${big}"`);
      assert.equal(all.success, true, all.error);
      assert.equal(all.data.length, 3000);
      const capped = await run(notebook(`SELECT n, filler FROM "${big}"`, 1500));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 1500);
    });

    it('Stop aborts the page request being sent and reads no more pages', async () => {
      const realFetch = m.hooks.fetch;
      const statements = [];
      let cancel = null;
      m.hooks.fetch = async (url, request) => {
        if (/ExecuteStatement$/.test(request.headers['x-amz-target'])) {
          statements.push(request.signal);
          // Press Stop while the second page is being asked for.
          if (statements.length === 2) cancel();
        }
        return realFetch(url, request);
      };
      try {
        const started = Date.now();
        const answer = await def.query(conn, `SELECT * FROM "${big}"`, { onCancelable: (fn) => (cancel = fn) });
        assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
        assert.ok(Date.now() - started < 5000, 'took too long');
        assert.equal(statements.length, 2, 'no page was read after Stop');
        assert.equal(statements[1].aborted, true, 'the second page request was not aborted');
      } finally {
        m.hooks.fetch = realFetch;
      }
    });
  },
});
