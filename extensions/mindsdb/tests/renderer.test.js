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

const register = (module, ipc) => {
  let item;
  module.activate({ connections: { register: (it) => { item = it; } }, ipc });
  return item;
};

test('defines the UI half with Studio shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.mindsdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', port: 3307, database: 'demo' }), 'h:3307/demo');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:47335/mindsdb');
  // No dbt profile, so no env fields.
  assert.equal(ui.envFields, undefined);
});

test('the form shows the server fields, the database picker, TLS and Test Connection', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Default project or database', 'Use TLS'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /MySQL API/.test(text)));

  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'mindsdb', name: 'remote', host: 'x', database: 'mindsdb', ssl: true } },
  });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
});

test('help texts point at the MySQL API port, not the HTTP port', () => {
  const { module } = load();
  const { Form } = register(module).ui;
  const helps = [];
  walk(Form({ onCancel() {} }), (n) => n.props && n.props.helperText && helps.push(n.props.helperText));
  assert.ok(helps.some((text) => /47335/.test(text) && /47334 is the HTTP port/.test(text)));
});

test('saving puts the login in Studio keystore; empty values are removed', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'mindsdb', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'mindsdb', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'mindsdb', password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });
});

test('a new connection starts on the defaults; saving trims and fills them in', () => {
  const { module } = load();
  const { emptyConnection, normalize } = module.internals;
  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 47335);
  assert.equal(empty.username, 'mindsdb');
  assert.equal(empty.database, 'mindsdb');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' mindsdb ', database: ' ', ssl: false, trustServerCertificate: true }))),
    { name: 'm', type: 'mindsdb', host: 'h', port: 47335, username: 'mindsdb', database: 'mindsdb', ssl: false, trustServerCertificate: false },
  );
});
