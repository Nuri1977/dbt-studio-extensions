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

test('defines rosetta-studio.memgraph with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.memgraph');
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
  assert.equal(ui.listDetails({ host: 'h', port: 27687, database: '' }), 'h:27687');
  assert.equal(ui.listDetails({ host: 'h', database: 'tenant1' }), 'h:7687/tenant1');
  assert.equal(ui.listDetails({ connectionString: 'bolt+s://abc.memgraph.cloud:7687' }), 'abc.memgraph.cloud:7687');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: URI or host fields, TLS, sign-in, the database picker, Server info and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'memgraph' });
  ['Connection Name', 'Connection URI', 'Host', 'Port', 'Use encryption (TLS)', 'Sign in with', 'Database'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  // No sign-in by default: no user or password fields.
  assert.ok(!labels(fresh).includes('Password'));
  ['List databases', 'Test Connection', 'Server info'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const signedIn = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'memgraph', name: 'x', host: 'h', authType: 'password', ssl: true } } });
  assert.ok(labels(signedIn).includes('User'));
  assert.ok(labels(signedIn).includes('Password'));
  assert.ok(labels(signedIn).some((label) => /Trust the server/.test(label)));
  const withUri = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'memgraph', name: 'y', connectionString: 'bolt+s://abc.memgraph.cloud:7687' } } });
  assert.ok(!labels(withUri).includes('Host'));
  assert.ok(!labels(withUri).includes('Use encryption (TLS)'));
});

test('a pasted URI gives up its login: the password is never saved in it', () => {
  const { module } = load();
  const { normalize, splitLogin } = module.internals;
  assert.deepEqual({ ...splitLogin('bolt+s://ada%40x:p%2Fw@abc.memgraph.cloud:7687') }, {
    connectionString: 'bolt+s://abc.memgraph.cloud:7687',
    username: 'ada@x',
    password: 'p/w',
  });
  const saved = normalize({ name: 'x', connectionString: ' bolt+s://ada:secret@h:7687 ', authType: 'none', port: '' });
  assert.equal(saved.connectionString, 'bolt+s://h:7687');
  assert.deepEqual([saved.authType, saved.username, saved.password, saved.port], ['password', 'ada', 'secret', 7687]);
  const none = normalize({ name: 'x', host: ' h ', authType: 'none', username: 'u', password: 'p', ssl: false, trustServerCertificate: true });
  assert.deepEqual([none.host, none.username, none.password, none.trustServerCertificate], ['h', '', '', false]);
  assert.equal(normalize({ name: 'x', host: 'h', authType: 'odd' }).authType, 'none');
});

test('saving puts the login in the Studio keystore; a new connection has no sign-in', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, infoText } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { authType: 'password', name: 'local', username: 'ada', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'ada', 'db-password-local': 'pw' });
  await storeLogin(secure, { authType: 'none', name: 'local' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });
  const empty = emptyConnection('x');
  assert.deepEqual(
    [empty.type, empty.host, empty.port, empty.authType, empty.username, empty.database, empty.connectionString],
    ['memgraph', 'localhost', 7687, 'none', '', '', ''],
  );
  assert.equal(infoText({ summary: 'Memgraph 3.15.0 · database memgraph' }), 'Memgraph 3.15.0 · database memgraph');
  assert.equal(infoText(null), 'Memgraph');
});
