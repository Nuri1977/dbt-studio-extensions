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

test("defines rosetta-studio.iris with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.iris');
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
  assert.equal(ui.listDetails({ host: 'h', port: 21972, namespace: 'DEMO' }), 'h:21972/DEMO');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:1972/USER');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ namespace: 'SALES', schema: 'mart' }, 'dbname'), 'SALES');
  assert.equal(ui.envFieldValue({ namespace: 'SALES', schema: 'mart' }, 'schema'), 'mart');
  assert.equal(ui.envFieldValue({}, 'dbname'), 'USER');
  assert.equal(ui.envFieldValue({}, 'schema'), 'SQLUser');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the server fields, the namespace and schema pickers, TLS and system schemas', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  const rows = [];
  walk(fresh, (n) => n.props && n.props.channel && rows.push(n));
  assert.deepEqual(rows.map((r) => r.props.channel), ['iris:list-namespaces', 'iris:list-schemas']);
  assert.deepEqual(rows.map((r) => r.props.value), ['USER', 'SQLUser']);
  ['Connection Name', 'Host', 'Port', 'User', 'Password'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(labels(fresh).some((label) => /^Use TLS/.test(label)));
  assert.ok(labels(fresh).some((label) => /^Show system schemas/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('Test Connection'));

  // A picker row renders a field and its List button.
  const row = rows[0].type(rows[0].props);
  assert.ok(labels(row).includes('Namespace'));
  assert.ok(texts(row).includes('List namespaces'));

  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'iris', name: 'prod', host: 'x', namespace: 'APP', ssl: true } },
  });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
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
  const saved = { name: 'local', username: '_SYSTEM', password: 'pw', namespace: 'USER', schema: 'demo' };
  await storeLogin(secure, saved);
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': '_SYSTEM', 'db-password-local': 'pw', 'db-dbname-local': 'USER', 'db-schema-local': 'demo' });
  await storeLogin(secure, { ...saved, password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 1972);
  assert.equal(empty.namespace, 'USER');
  assert.equal(empty.schema, 'SQLUser');
  assert.equal(empty.username, '_SYSTEM');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' u ', namespace: ' ', schema: '', ssl: false, trustServerCertificate: true }))),
    { name: 'm', type: 'iris', host: 'h', port: 1972, namespace: 'USER', username: 'u', schema: 'SQLUser', ssl: false, trustServerCertificate: false, showSystemSchemas: false },
  );
});
