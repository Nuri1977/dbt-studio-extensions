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

const register = (module, ipc) => {
  let item;
  module.activate({ connections: { register: (it) => { item = it; } }, ipc });
  return item;
};

test('defines rosetta-studio.arangodb with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.arangodb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, without dbt, and its own icon', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(item.descriptor.capabilities.dbt, false);
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(ui.icon.split(',')[1], 'base64').toString('utf8'), fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8'));
  assert.equal(ui.listDetails({ host: 'h', port: 28529, database: '' }), 'h:28529');
  assert.equal(ui.listDetails({ host: 'h', database: 'demo', ssl: true }), 'https://h:8529/demo');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: host, port, TLS, sign-in, the database picker, Server info and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'arangodb' });
  ['Connection Name', 'Host', 'Port', 'Use TLS (https)', 'Sign in with', 'User', 'Password', 'Database'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('JWT'));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  ['List databases', 'Test Connection', 'Server info'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const jwt = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'arangodb', name: 'x', host: 'h', authType: 'jwt', ssl: true } } });
  assert.ok(labels(jwt).includes('JWT'));
  assert.ok(!labels(jwt).includes('Password'));
  assert.ok(labels(jwt).some((label) => /Trust the server/.test(label)));
  const none = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'arangodb', name: 'y', host: 'h', authType: 'none' } } });
  assert.ok(!labels(none).includes('User'));
});

test('normalize: a pasted URL fills host, port and TLS; secrets of an unchosen sign-in are dropped', () => {
  const { module } = load();
  const { normalize, fromUrl } = module.internals;
  assert.deepEqual({ ...fromUrl('https://abc.arangodb.cloud:18529/_db/demo') }, { host: 'abc.arangodb.cloud', port: 18529, ssl: true });
  assert.deepEqual({ ...fromUrl('http://user:pw@[::1]') }, { host: '::1', port: 8529, ssl: false });
  assert.equal(fromUrl('db.example'), null);
  const jwt = normalize({ name: 'x', host: 'https://abc.arangodb.cloud:8529', authType: 'jwt', token: ' Bearer abc ', username: 'root', password: 'pw', trustServerCertificate: true });
  assert.deepEqual([jwt.host, jwt.port, jwt.ssl, jwt.token, jwt.username, jwt.password, jwt.trustServerCertificate], ['abc.arangodb.cloud', 8529, true, 'abc', '', '', true]);
  const basic = normalize({ name: 'x', host: ' h ', port: '', authType: 'basic', username: '', password: 'p', token: 't', trustServerCertificate: true });
  assert.deepEqual([basic.host, basic.port, basic.username, basic.password, basic.token, basic.trustServerCertificate], ['h', 8529, 'root', 'p', '', false]);
  assert.equal(normalize({ name: 'x', host: 'h', authType: 'odd' }).authType, 'basic');
  const none = normalize({ name: 'x', host: 'h', authType: 'none', username: 'u', password: 'p', token: 't' });
  assert.deepEqual([none.username, none.password, none.token], ['', '', '']);
});

test('saving puts the login in the Studio keystore (user and password, or the JWT); a new connection signs in as root', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, infoText } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { authType: 'basic', name: 'local', username: 'root', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'pw' });
  await storeLogin(secure, { authType: 'jwt', name: 'local', token: 'abc' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'abc' });
  await storeLogin(secure, { authType: 'none', name: 'local' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });
  const empty = emptyConnection('x');
  assert.deepEqual([empty.type, empty.host, empty.port, empty.authType, empty.username, empty.database, empty.ssl], ['arangodb', 'localhost', 8529, 'basic', 'root', '', false]);
  assert.equal(infoText({ summary: 'ArangoDB 3.12.14 · database demo' }), 'ArangoDB 3.12.14 · database demo');
  assert.equal(infoText(null), 'ArangoDB');
});
