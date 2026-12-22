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

test("defines rosetta-studio.clickhouse with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.clickhouse');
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
  assert.equal(ui.listDetails({ host: 'h', port: 8123, database: 'demo' }), 'http://h:8123/demo');
  assert.equal(ui.listDetails({ host: 'play.clickhouse.com', secure: true }), 'https://play.clickhouse.com:8443/default');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'dbname'), 'demo');
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'schema'), 'demo');
  assert.equal(ui.envFieldValue({}, 'schema'), 'default');
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'other'), '');
});

test('the form shows the server fields, HTTPS and the database picker', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'ch' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Use HTTPS (TLS)', 'Database'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.equal(labels(fresh).includes('Trust the server certificate (self-signed, not checked)'), false);
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));

  const editing = Form({
    onCancel() {},
    connection: { id: 'c1', connection: { type: 'clickhouse', name: 'play', host: 'play.clickhouse.com', port: 443, secure: true, database: 'default' } },
  });
  assert.ok(labels(editing).includes('Trust the server certificate (self-signed, not checked)'));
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
  await storeLogin(secure, { name: 'local', username: 'studio', password: 'pw', database: 'demo' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'studio',
    'db-password-local': 'pw',
    'db-dbname-local': 'demo',
    'db-schema-local': 'demo',
  });
  await storeLogin(secure, { name: 'local', username: 'studio', password: '', database: 'demo' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 8123);
  assert.equal(empty.username, 'default');
  assert.equal(empty.database, 'default');
  assert.equal(empty.secure, false);

  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'p', host: ' play.clickhouse.com ', port: '', secure: true, username: ' explorer ', database: '' }))), {
    name: 'p',
    type: 'clickhouse',
    host: 'play.clickhouse.com',
    port: 8443,
    secure: true,
    trustServerCertificate: false,
    username: 'explorer',
    database: 'default',
  });
  assert.equal(normalize({ host: 'h', port: '8124', trustServerCertificate: true }).trustServerCertificate, false);
});
