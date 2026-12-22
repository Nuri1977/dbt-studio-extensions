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

test('defines rosetta-studio.mongodb with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.mongodb');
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
  assert.equal(ui.listDetails({ host: 'h', port: 27017, database: 'shop' }), 'h:27017/shop');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:27017');
  assert.equal(ui.listDetails({ connectionString: 'mongodb+srv://cluster0.example.net/?retryWrites=true', database: 'app' }), 'cluster0.example.net/app');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: host fields or a connection string, the sign-in fields, the list button and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'mongodb' });
  ['Connection Name', 'Connection string', 'Host', 'Port', 'Sign in with', 'Database', 'Use TLS'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Password'));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const withLogin = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'mongodb', name: 'x', connectionString: 'mongodb+srv://c.example.net/', authType: 'password', ssl: true } },
  });
  ['User', 'Password', 'Authentication database'].forEach((label) => assert.ok(labels(withLogin).includes(label), label));
  assert.ok(!labels(withLogin).includes('Host'));
  assert.ok(labels(withLogin).some((label) => /Trust the server/.test(label)));
});

test('a pasted connection string gives up its login: the password is never saved in it', () => {
  const { module } = load();
  const { normalize, splitLogin } = module.internals;
  assert.deepEqual({ ...splitLogin('mongodb+srv://ada%40x:p%2Fw@cluster0.example.net/shop?retryWrites=true') }, {
    connectionString: 'mongodb+srv://cluster0.example.net/shop?retryWrites=true',
    username: 'ada@x',
    password: 'p/w',
  });
  assert.deepEqual({ ...splitLogin('mongodb://h:27017/') }, { connectionString: 'mongodb://h:27017/' });
  const saved = normalize({ name: 'x', connectionString: ' mongodb://ada:secret@h1,h2/shop ', authType: 'none', port: '' });
  assert.equal(saved.connectionString, 'mongodb://h1,h2/shop');
  assert.equal(saved.authType, 'password');
  assert.equal(saved.username, 'ada');
  assert.equal(saved.password, 'secret');
  assert.ok(!JSON.stringify(saved.connectionString).includes('secret'));
  assert.equal(saved.port, 27017);
  // No sign-in: no user, password or auth database is kept.
  const none = normalize({ name: 'x', host: ' h ', authType: 'none', username: 'u', password: 'p', authSource: 'admin', ssl: false, trustServerCertificate: true });
  assert.deepEqual([none.host, none.username, none.password, none.authSource, none.trustServerCertificate], ['h', '', '', '', false]);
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
  await storeLogin(secure, { authType: 'password', name: 'local', username: 'studio', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'studio', 'db-password-local': 'pw' });
  // A sign-in without a password removes an old one.
  await storeLogin(secure, { authType: 'none', name: 'local', username: 'studio', password: 'pw' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.has('db-user-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.type, 'mongodb');
  assert.equal(empty.port, 27017);
  assert.equal(empty.password, '');
  assert.equal(empty.connectionString, '');
});
