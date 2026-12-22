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

test("defines rosetta-studio.pgduckdb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.pgduckdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, database: 'shop' }), "h:1234/shop");
  assert.equal(ui.listDetails({ host: 'h' }), "h:5432/postgres");
  assert.equal(ui.listDetails({ host: 'h', forceExecution: true }), "h:5432/postgres · DuckDB");
  assert.deepEqual([...ui.envFields], ["dbname", "schema"]);
  assert.equal(ui.envFieldValue({ database: 'shop' }, "dbname"), "shop");
  assert.equal(ui.envFieldValue({}, "dbname"), "postgres");
  assert.equal(ui.envFieldValue({ schema: 'marts' }, "schema"), "marts");
  assert.equal(ui.envFieldValue({}, "schema"), "public");
  assert.equal(ui.envFieldValue({}, "other"), "");
});

test('the form shows the server fields, the schema picker and TLS', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ["Connection Name", "Host", "Port", "Database", "User", "Password", "SSL mode", "Schema"].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes("List schemas"));
  assert.ok(texts(fresh).includes('Test Connection'));
  // The DuckDB option, its help, the server check and the examples.
  assert.ok(labels(fresh).includes('Run queries with DuckDB'));
  assert.ok(texts(fresh).some((text) => /duckdb\.force_execution/.test(text)));
  assert.ok(texts(fresh).includes('Check pg_duckdb'));
  ['read_csv(', 'read_parquet(', 'USING duckdb', 'duckdb.query('].forEach((needle) =>
    assert.ok(texts(fresh).some((text) => text.includes(needle)), needle),
  );
  let checkbox = null;
  walk(fresh, (node) => node.props && node.props.label === 'Run queries with DuckDB' && (checkbox = node.props.control));
  assert.equal(checkbox.props.checked, false);


  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'pgduckdb', name: 'cloud', host: 'x', sslmode: 'require', forceExecution: true } },
  });
  const ssl = [];
  walk(edited, (node) => node.props && node.props.label === 'SSL mode' && ssl.push(node.props.value));
  assert.deepEqual(ssl, ['require']);
  let forced = null;
  walk(edited, (node) => node.props && node.props.label === 'Run queries with DuckDB' && (forced = node.props.control.props.checked));
  assert.equal(forced, true);
});

test('saving puts the login and the env fields where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'u', password: 'pw', database: 'shop', schema: 'marts' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'u', 'db-password-local': 'pw', 'db-dbname-local': 'shop', 'db-schema-local': 'marts' });
  await storeLogin(secure, { ...{ name: 'local', username: 'u', password: 'pw', database: 'shop', schema: 'marts' }, password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 5432);
  assert.equal(empty.username, "postgres");
  assert.equal(empty.database, "postgres");
  assert.equal(empty.schema, "public");
  assert.equal(empty.sslmode, "disable");
  assert.equal(empty.forceExecution, false);
  assert.equal(normalize({ host: 'h', forceExecution: true }).forceExecution, true);
  assert.equal(normalize({ host: 'h', forceExecution: 'on' }).forceExecution, false);
  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', database: '', schema: ' ', username: ' u ', sslmode: '' }))), { name: 'n', type: 'pgduckdb', host: 'h', port: 5432, database: 'postgres', schema: 'public', username: 'u', sslmode: 'disable', forceExecution: false });
});
