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

test("defines rosetta-studio.firebolt with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.firebolt');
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
  assert.equal(ui.listDetails({ host: 'h', port: 3473, database: 'demo' }), 'http://h:3473/demo');
  assert.equal(ui.listDetails({ mode: 'cloud', account: 'acme', engine: 'e', database: 'sales' }), 'acme/e/sales');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'demo', schema: 'marts' }, 'dbname'), 'demo');
  assert.equal(ui.envFieldValue({ database: 'demo', schema: 'marts' }, 'schema'), 'marts');
  assert.equal(ui.envFieldValue({}, 'dbname'), 'firebolt');
  assert.equal(ui.envFieldValue({}, 'schema'), 'public');
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'other'), '');
});

test('the form shows Core fields, or Cloud fields for a Cloud connection', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'fb' });
  ['Connection Name', 'Firebolt', 'Host', 'Port', 'Use HTTPS (TLS)', 'Database', 'Schema'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  ['Client ID', 'Client secret', 'Account', 'Engine'].forEach((label) => assert.equal(labels(fresh).includes(label), false, label));
  assert.ok(texts(fresh).includes('Firebolt Core'));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));

  const editing = Form({
    onCancel() {},
    connection: { id: 'c1', connection: { type: 'firebolt', name: 'prod', mode: 'cloud', account: 'acme', database: 'sales' } },
  });
  ['Account', 'Client ID', 'Client secret', 'Engine', 'Database', 'Schema'].forEach((label) => assert.ok(labels(editing).includes(label), label));
  assert.equal(labels(editing).includes('Host'), false);
  assert.equal(labels(editing).includes('Use HTTPS (TLS)'), false);
});

test('saving puts the login and the database where dbt reads them (Studio keystore)', async () => {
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
  await storeLogin(secure, { name: 'local', username: 'client', password: 'secret', database: 'sales', schema: 'marts' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'client',
    'db-password-local': 'secret',
    'db-dbname-local': 'sales',
    'db-schema-local': 'marts',
  });
  await storeLogin(secure, { name: 'local', username: '', password: '', database: 'firebolt', schema: 'public' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.has('db-user-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.mode, 'core');
  assert.equal(empty.port, 3473);
  assert.equal(empty.database, 'firebolt');
  assert.equal(empty.schema, 'public');

  const coreSaved = normalize({ name: 'c', host: ' localhost ', port: '', database: '', schema: '', username: 'x' });
  assert.equal(coreSaved.mode, 'core');
  assert.equal(coreSaved.host, 'localhost');
  assert.equal(coreSaved.port, 3473);
  assert.equal(coreSaved.username, '');
  assert.equal(coreSaved.database, 'firebolt');
  const cloudSaved = normalize({ name: 'p', mode: 'cloud', host: 'h', port: 3473, account: ' acme ', username: ' id ', password: 's', database: 'sales' });
  assert.equal(cloudSaved.host, '');
  assert.equal('port' in cloudSaved, false);
  assert.equal(cloudSaved.account, 'acme');
  assert.equal(cloudSaved.username, 'id');
  assert.equal(cloudSaved.schema, 'public');
});
