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

  // React stand-in: elements are plain objects, state is kept per render.
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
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
  // Pickers draw their text field through renderInput.
  if (node.props && typeof node.props.renderInput === 'function') walk(node.props.renderInput({}), visit);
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

test("defines rosetta-studio.dremio with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.dremio');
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
  assert.equal(ui.listDetails({ host: 'h', port: 9047, context: 'demo' }), 'h:9047 / demo');
  assert.equal(ui.listDetails({ edition: 'cloud', projectId: 'p-1' }), 'Dremio Cloud p-1');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ dremioSpace: 'demo', dremioSpaceFolder: 'marts' }, 'dbname'), 'demo');
  assert.equal(ui.envFieldValue({ dremioSpace: 'demo', dremioSpaceFolder: 'marts' }, 'schema'), 'marts');
});

test('the form: Software with a password, a token, and Dremio Cloud', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });

  const fresh = Form({ onCancel() {}, suggestedName: 'dremio' });
  [
    'Connection Name',
    'Dremio',
    'Host',
    'Port',
    'Use HTTPS',
    'Sign in with',
    'User',
    'Password',
    'Default context',
    'Object storage source (tables)',
    'Object storage path',
    'Space (views)',
    'Space folder',
  ].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Project ID'));
  assert.ok(texts(fresh).includes('List spaces and sources'));

  const token = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'dremio', name: 'x', host: 'h', authType: 'token', https: true } } });
  assert.ok(labels(token).includes('Personal access token'));
  assert.ok(!labels(token).includes('Password'));
  assert.ok(labels(token).some((label) => /Trust the server/.test(label)));

  const cloud = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'dremio', name: 'x', edition: 'cloud' } } });
  assert.ok(labels(cloud).includes('Project ID'));
  assert.ok(labels(cloud).includes('API host'));
  assert.ok(!labels(cloud).includes('Sign in with'));
  assert.ok(!labels(cloud).includes('Use HTTPS'));
});

test('saving puts the login and the dbt space where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'local', authType: 'password', username: 'dremio', password: 'pw', token: 'old', dremioSpace: 'demo', dremioSpaceFolder: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'dremio', 'db-password-local': 'pw', 'db-dbname-local': 'demo' });
  await storeLogin(secure, { name: 'local', edition: 'cloud', authType: 'password', username: '', password: 'pw', token: 'pat' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'pat' });
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.port, 9047);
  assert.equal(empty.authType, 'password');
  assert.equal(empty.objectStorageSource, '$scratch');
  assert.equal(empty.dremioSpace, '@user');
});
