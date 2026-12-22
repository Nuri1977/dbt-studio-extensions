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

test('defines rosetta-studio.redis with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.redis');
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
  assert.equal(ui.listDetails({ host: 'h', port: 6379, database: 2 }), 'h:6379/2');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:6379/0');
  assert.equal(ui.listDetails({ connectionString: 'rediss://c.example.com:12345', database: 0 }), 'c.example.com:12345/0');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: host fields or a connection string, the login, the database picker and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'redis' });
  ['Connection Name', 'Connection string', 'Host', 'Port', 'User', 'Password', 'Database', 'Use TLS'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('db15'));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));
  assert.ok(texts(fresh).some((text) => /FLUSHALL/.test(text)));
  assert.ok(!labels(fresh).some((label) => /Skip certificate/.test(label)));

  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'redis', name: 'x', connectionString: 'rediss://c.example.com:6380', ssl: true, database: 20 } },
  });
  assert.ok(!labels(tls).includes('Host'));
  assert.ok(labels(tls).some((label) => /Skip certificate check/.test(label)));
  // A database above 15 still shows.
  assert.ok(texts(tls).includes('db20'));
});

test('a pasted connection string gives up its login and database: the password is never saved in it', () => {
  const { module } = load();
  const { normalize, splitLogin } = module.internals;
  assert.deepEqual({ ...splitLogin('rediss://ada%40x:p%2Fw@c.example.com:6380/2') }, {
    connectionString: 'rediss://c.example.com:6380',
    tls: true,
    username: 'ada@x',
    password: 'p/w',
    database: 2,
  });
  assert.deepEqual({ ...splitLogin('redis://:secret@h:6379') }, { connectionString: 'redis://h:6379', tls: false, username: '', password: 'secret' });
  assert.deepEqual({ ...splitLogin('redis://h') }, { connectionString: 'redis://h', tls: false });
  const saved = normalize({ name: 'x', connectionString: ' rediss://default:secret@c.example.com:12345/3 ', port: '', database: 0, trustServerCertificate: true });
  assert.equal(saved.connectionString, 'rediss://c.example.com:12345');
  assert.equal(saved.username, 'default');
  assert.equal(saved.password, 'secret');
  assert.equal(saved.database, 3);
  assert.equal(saved.ssl, true);
  assert.equal(saved.trustServerCertificate, true);
  assert.ok(!saved.connectionString.includes('secret'));
  assert.equal(saved.port, 6379);
  assert.equal(saved.sampleLimit, 10000);
  const plain = normalize({ name: 'x', host: ' h ', database: '4', ssl: false, trustServerCertificate: true, keyPattern: ' user:* ', sampleLimit: '500' });
  assert.deepEqual([plain.host, plain.database, plain.trustServerCertificate, plain.keyPattern, plain.sampleLimit], ['h', 4, false, 'user:*', 500]);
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
  await storeLogin(secure, { name: 'local', username: 'studio', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'studio', 'db-password-local': 'pw' });
  // Empty fields remove old values.
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.type, 'redis');
  assert.equal(empty.port, 6379);
  assert.equal(empty.database, 0);
  assert.equal(empty.password, '');
  assert.equal(empty.connectionString, '');
});
