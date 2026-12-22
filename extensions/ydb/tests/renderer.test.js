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
  // The folder picker's text field is drawn by renderInput.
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

const formOf = () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  return Form;
};

test("defines rosetta-studio.ydb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.ydb');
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
  assert.equal(ui.listDetails({ host: 'h', port: 2136, database: '/local' }), 'grpc://h:2136/local');
  assert.equal(ui.listDetails({ host: 'h', ssl: true }), 'grpcs://h:2135/local');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: '/local', schema: 'dbt' }, 'dbname'), '/local');
  assert.equal(ui.envFieldValue({ database: '/local', schema: 'dbt' }, 'schema'), 'dbt');
  assert.equal(ui.envFieldValue({}, 'schema'), '');
});

test('the form shows the server, TLS, database, sign-in and folder fields', () => {
  const Form = formOf();
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Endpoint host', 'Port', 'Use TLS (grpcs)', 'Database', 'Sign in with', 'Folder for dbt models'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('User'));
  assert.ok(!labels(fresh).includes('Access token'));
  assert.ok(!labels(fresh).some((label) => /CA certificate/.test(label)));
  assert.ok(texts(fresh).includes('List folders'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).includes('Advanced settings'));

  const saved = (connection) => Form({ onCancel() {}, connection: { id: '1', connection: { type: 'ydb', name: 'c', host: 'h', database: '/local', ...connection } } });
  const staticForm = saved({ authType: 'static', ssl: true });
  assert.ok(labels(staticForm).includes('User'));
  assert.ok(labels(staticForm).includes('Password'));
  assert.ok(labels(staticForm).some((label) => /CA certificate/.test(label)));
  const tokenForm = saved({ authType: 'token' });
  assert.ok(labels(tokenForm).includes('Access token'));
  assert.ok(!labels(tokenForm).includes('Password'));
});

test('saving puts the login and the env fields where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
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
  const local = { name: 'local', authType: 'static', username: 'root', password: 'pw', database: '/local', schema: 'dbt' };
  await storeLogin(secure, local);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'root',
    'db-password-local': 'pw',
    'db-dbname-local': '/local',
    'db-schema-local': 'dbt',
  });
  // A switch to a token removes the user and password.
  await storeLogin(secure, { ...local, authType: 'token', token: 't1', schema: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 't1', 'db-dbname-local': '/local' });
  await storeLogin(secure, { ...local, authType: 'anonymous' });
  assert.equal(store.has('db-token-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 2136);
  assert.equal(empty.database, '/local');
  assert.equal(empty.authType, 'anonymous');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' grpcs://h ', port: '', ssl: true, caFile: ' /ca.pem ', database: 'local/', authType: 'token', token: ' t ', username: 'old', password: 'old', schema: '/marts/' }))),
    { name: 'm', type: 'ydb', host: 'h', port: 2135, ssl: true, caFile: '/ca.pem', database: '/local', authType: 'token', username: '', password: '', token: 't', schema: 'marts', skipDiscovery: false },
  );
  assert.equal(normalize({ authType: 'nope' }).authType, 'anonymous');
});
