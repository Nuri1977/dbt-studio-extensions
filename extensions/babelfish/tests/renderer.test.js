// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor } = require('../main.js').internals;

const load = () => {
  let factory = null;
  let defined = null;
  const window = {
    rosettaStudio: {
      define: (id, deps, fn) => {
        defined = { id, deps };
        factory = fn;
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window });

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
  };
  const Mui = new Proxy({}, { get: (_target, name) => String(name) });
  const Router = { useNavigate: () => () => {} };
  const mutation = () => ({ mutate: () => {}, isLoading: false });
  const studio = {
    ConnectionHeader: 'ConnectionHeader',
    useGetConnections: () => ({ data: [] }),
    useConnectionNameValidation: () => ({ validateName: () => ({ isValid: true }) }),
    useConfigureConnection: mutation,
    useUpdateConnection: mutation,
    useTestConnection: mutation,
  };
  return { defined, module: factory(React, Mui, Router, studio) };
};

const walk = (node, visit) => {
  if (!node || typeof node !== 'object') return;
  visit(node);
  (node.children || []).flat().forEach((child) => walk(child, visit));
};
const labels = (node) => {
  const out = [];
  walk(node, (n) => n.props && n.props.label && out.push(n.props.label));
  return out;
};
const texts = (node) => {
  const out = [];
  walk(node, (n) => (n.children || []).flat().forEach((c) => typeof c === 'string' && out.push(c)));
  return out;
};

test("defines rosetta-studio.babelfish with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.babelfish');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half; dbt reads the PostgreSQL side', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', port: 21433, database: 'demo' }), 'h:21433/demo');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:1433/master');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ pgDatabase: 'bbf' }, 'dbname'), 'bbf');
  assert.equal(ui.envFieldValue({}, 'dbname'), 'babelfish_db');
  assert.equal(ui.envFieldValue({ database: 'demo', schema: 'dbo', migrationMode: 'multi-db' }, 'schema'), 'demo_dbo');
  assert.equal(ui.envFieldValue({ pgSchema: 'demo_marts' }, 'schema'), 'demo_marts');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form has both ports, the pickers, the language choice and the PostgreSQL side', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'TDS port', 'PostgreSQL port', 'User', 'Password', 'Database', 'Schema', 'Query language',
    'Encrypt (TLS on the TDS port)', 'PostgreSQL database', 'Migration mode', 'PostgreSQL schema', 'SSL mode (PostgreSQL port)']
    .forEach((label) => assert.ok(labels(fresh).includes(label), label));
  // The trust option shows only with Encrypt on.
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  ['List databases', 'List schemas', 'Test Connection', 'Check server'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(texts(fresh).includes('PostgreSQL side (dbt): babelfish_db, schema master_dbo'));

  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'babelfish', name: 'aurora', host: 'x', encrypt: true, language: 'postgres', database: 'demo', migrationMode: 'multi-db' } },
  });
  assert.ok(labels(edited).some((label) => /Trust the server/.test(label)));
  const language = [];
  walk(edited, (node) => node.props && node.props.label === 'Query language' && language.push(node.props.value));
  assert.deepEqual(language, ['postgres']);
  assert.ok(texts(edited).includes('PostgreSQL side (dbt): babelfish_db, schema demo_dbo'));
});

test('saving stores the login and the PostgreSQL database and schema where dbt reads them', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, mappedSchema } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  const saved = normalize({ name: 'local', username: 'u', password: 'pw', database: 'demo', schema: 'dbo', migrationMode: 'multi-db' });
  await storeLogin(secure, saved);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'u',
    'db-password-local': 'pw',
    'db-dbname-local': 'babelfish_db',
    'db-schema-local': 'demo_dbo',
  });
  await storeLogin(secure, { ...saved, password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.deepEqual(
    [empty.name, empty.port, empty.pgPort, empty.database, empty.schema, empty.username, empty.pgDatabase, empty.language, empty.encrypt],
    ['x', 1433, 5432, 'master', 'dbo', 'babelfish_user', 'babelfish_db', 'tsql', false],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', pgPort: '', database: '', schema: ' ', username: ' u ', sslmode: '' }))),
    {
      name: 'n', type: 'babelfish', host: 'h', port: 1433, pgPort: 5432, database: 'master', schema: 'dbo', username: 'u',
      pgDatabase: 'babelfish_db', language: 'tsql', encrypt: false, trustServerCertificate: true, sslmode: 'disable',
      migrationMode: 'single-db', pgSchema: 'master_dbo',
    },
  );
  assert.equal(normalize({ database: 'demo', schema: 'dbo' }).pgSchema, 'dbo');
  assert.equal(normalize({ database: 'demo', schema: 'dbo', pgSchema: 'custom' }).pgSchema, 'custom');
  assert.equal(mappedSchema('Demo', 'Sales', 'multi-db'), 'demo_sales');
});

test('Check server reads as one line for both ports', () => {
  const { module } = load();
  const { describeInfo } = module.internals;
  const both = describeInfo({
    tds: { ok: true, babelfishVersion: '6.1.0', productVersion: '12.0.2000.8', migrationMode: 'multi-db', database: 'demo' },
    postgres: { ok: true, version: '18.4', database: 'babelfish_db', schema: 'demo_dbo', schemaExists: true },
  });
  assert.equal(both.severity, 'success');
  assert.equal(both.text, 'TDS: Babelfish 6.1.0 (SQL Server 12.0.2000.8), multi-db mode, database demo. PostgreSQL 18.4: database babelfish_db, schema demo_dbo.');
  const pgDown = describeInfo({ tds: { ok: true, babelfishVersion: '6.1.0', productVersion: '12', migrationMode: 'single-db', database: 'master' }, postgres: { ok: false, error: 'refused' } });
  assert.equal(pgDown.severity, 'warning');
  assert.match(pgDown.text, /PostgreSQL port: refused \(dbt and PostgreSQL queries need it\)/);
  assert.equal(describeInfo({ tds: { ok: false, error: 'x' }, postgres: { ok: false } }).severity, 'error');
});
