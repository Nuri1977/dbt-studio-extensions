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

test("defines rosetta-studio.iotdb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.iotdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and a neutral icon', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  const { descriptor } = registered[0];
  assert.deepEqual(JSON.parse(JSON.stringify(descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  // The same SQL rules for each model as the main half.
  ['tree', 'table'].forEach((model) =>
    assert.deepEqual({ ...descriptor.sql.rulesFor({ model }) }, mainDescriptor.sql.rulesFor({ model })),
  );
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', port: 18081, model: 'table', database: 'demo' }), 'http://h:18081 · table · demo');
  assert.equal(ui.listDetails({ host: 'h', ssl: true }), 'https://h:18080 · tree');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the REST port, sign-in, data model, database picker and Test', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'REST port', 'User', 'Password', 'Data model', 'Database'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(labels(fresh).some((label) => /^Use HTTPS/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter/.test(text)));

  const secured = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'iotdb', name: 'prod', host: 'x', ssl: true, model: 'table', database: 'demo' } },
  });
  assert.ok(labels(secured).some((label) => /Trust the server/.test(label)));
});

test('saving trims the settings and puts the user and password in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'root', password: 'root' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'root' });
  await storeLogin(secure, { name: 'local', username: 'root', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root' });
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 18080);
  assert.equal(empty.username, 'root');
  assert.equal(empty.model, 'tree');
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', host: ' http://h/ ', port: '', username: ' root ', password: 'pw ', model: 'odd', database: ' root.demo ', ssl: false, trustServerCertificate: true }),
      ),
    ),
    { name: 'm', type: 'iotdb', host: 'h', port: 18080, ssl: false, trustServerCertificate: false, username: 'root', password: 'pw ', model: 'tree', database: 'root.demo' },
  );
  const table = normalize({ host: 'h', port: '18081', model: 'table', ssl: true, trustServerCertificate: true });
  assert.equal(table.model, 'table');
  assert.equal(table.port, 18081);
  assert.equal(table.trustServerCertificate, true);
});
