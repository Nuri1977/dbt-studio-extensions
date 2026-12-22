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

test('defines rosetta-studio.neo4j with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.neo4j');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, without dbt, and a neutral icon', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(item.descriptor.capabilities.dbt, false);
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(ui.icon.split(',')[1], 'base64').toString('utf8'), fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8'));
  assert.equal(ui.listDetails({ host: 'h', port: 7687, database: 'movies' }), 'h:7687/movies');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:7687');
  assert.equal(ui.listDetails({ connectionString: 'neo4j+s://abc.databases.neo4j.io', database: 'neo4j' }), 'abc.databases.neo4j.io/neo4j');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: URI or host fields, encryption, the sign-in fields, the list button and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'neo4j' });
  ['Connection Name', 'Connection URI', 'Host', 'Port', 'Use encryption (TLS)', 'Sign in with', 'User', 'Password', 'Database'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Advanced settings'));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const withUri = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'neo4j', name: 'x', connectionString: 'neo4j+s://abc.databases.neo4j.io', authType: 'none' } },
  });
  assert.ok(!labels(withUri).includes('Host'));
  assert.ok(!labels(withUri).includes('Use encryption (TLS)'));
  assert.ok(!labels(withUri).includes('Password'));
  const tls = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'neo4j', name: 'y', host: 'h', ssl: true } } });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
});

test('a pasted URI gives up its login: the password is never saved in it', () => {
  const { module } = load();
  const { normalize, splitLogin } = module.internals;
  assert.deepEqual({ ...splitLogin('neo4j+s://ada%40x:p%2Fw@abc.databases.neo4j.io') }, {
    connectionString: 'neo4j+s://abc.databases.neo4j.io',
    username: 'ada@x',
    password: 'p/w',
  });
  assert.deepEqual({ ...splitLogin('bolt://h:7687') }, { connectionString: 'bolt://h:7687' });
  const saved = normalize({ name: 'x', connectionString: ' bolt+s://ada:secret@h:7687 ', authType: 'none', port: '' });
  assert.equal(saved.connectionString, 'bolt+s://h:7687');
  assert.equal(saved.authType, 'password');
  assert.equal(saved.username, 'ada');
  assert.equal(saved.password, 'secret');
  assert.ok(!JSON.stringify(saved.connectionString).includes('secret'));
  assert.equal(saved.port, 7687);
  // An empty user is neo4j; no sign-in keeps no user or password.
  assert.equal(normalize({ name: 'x', host: 'h', authType: 'password', username: ' ', password: 'p' }).username, 'neo4j');
  const none = normalize({ name: 'x', host: ' h ', authType: 'none', username: 'u', password: 'p', ssl: false, trustServerCertificate: true });
  assert.deepEqual([none.host, none.username, none.password, none.trustServerCertificate], ['h', '', '', false]);
});

test('saving puts the login in the Studio keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { authType: 'password', name: 'local', username: 'neo4j', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'neo4j', 'db-password-local': 'pw' });
  // A sign-in without a password removes an old one.
  await storeLogin(secure, { authType: 'none', name: 'local', username: 'neo4j', password: 'pw' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.has('db-user-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.deepEqual(
    [empty.type, empty.port, empty.username, empty.password, empty.database, empty.authType, empty.connectionString],
    ['neo4j', 7687, 'neo4j', '', 'neo4j', 'password', ''],
  );
});
