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

test("defines rosetta-studio.proton with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.proton');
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
  assert.equal(ui.listDetails({ host: 'tp', secure: true }), 'https://tp:8123/default');
  assert.equal(ui.accentColor, '#5B2DB8');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'dbname'), 'demo');
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'schema'), 'demo');
  assert.equal(ui.envFieldValue({}, 'schema'), 'default');
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'other'), '');
});

test('the form shows the server fields, the dbt port, the streaming window, HTTPS and the database picker', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'tp' });
  ['Connection Name', 'Host', 'Port', 'dbt port', 'User', 'Password', 'Use HTTPS (TLS)', 'Database', 'Streaming query window (seconds)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.equal(labels(fresh).includes('Trust the server certificate (self-signed, not checked)'), false);
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));

  const editing = Form({
    onCancel() {},
    connection: { id: 'c1', connection: { type: 'proton', name: 'tls', host: 'tp.example.com', port: 8443, secure: true, database: 'default' } },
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
  assert.equal(empty.nativePort, 7587);
  assert.equal(empty.streamSeconds, 10);
  assert.equal(empty.type, 'proton');
  assert.equal(empty.username, 'default');
  assert.equal(empty.database, 'default');
  assert.equal(empty.secure, false);

  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'p', host: ' localhost ', port: '', nativePort: '', streamSeconds: '', secure: true, username: ' studio ', database: '' }))), {
    name: 'p',
    type: 'proton',
    host: 'localhost',
    port: 8123,
    nativePort: 7587,
    streamSeconds: 10,
    secure: true,
    trustServerCertificate: false,
    username: 'studio',
    database: 'default',
  });
  assert.equal(normalize({ host: 'h', port: '28123', nativePort: '27587', streamSeconds: '0' }).nativePort, 27587);
  assert.equal(normalize({ host: 'h', streamSeconds: '0' }).streamSeconds, 0);
  assert.equal(normalize({ host: 'h', streamSeconds: '-5' }).streamSeconds, 0);
  assert.equal(normalize({ host: 'h', port: '8124', trustServerCertificate: true }).trustServerCertificate, false);
});
