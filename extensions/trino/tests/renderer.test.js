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
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), {
    window,
    encodeURIComponent,
  });

  // React stand-in: elements are plain objects, state is kept per render.
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  };
  const tag = (name) => name;
  const Mui = new Proxy({}, { get: (_target, name) => tag(String(name)) });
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

const labels = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (node.props && node.props.label) out.push(node.props.label);
  (node.children || []).flat().forEach((child) => labels(child, out));
  return out;
};

test('defines rosetta-studio.trino with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.trino');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) }, ipc: {} });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml/);
  assert.equal(ui.listDetails({ host: 'h', port: 8080, catalog: 'hive', schema: 'sales' }), 'h:8080/hive/sales');
  assert.equal(ui.listDetails({ host: 'g', https: true }), 'g:443');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ catalog: 'hive' }, 'dbname'), 'hive');
  assert.equal(ui.envFieldValue({ schema: 'sales' }, 'schema'), 'sales');
});

// The labels of the Autocomplete pickers sit in their renderInput.
const pickerLabels = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (node.props && typeof node.props.renderInput === 'function') {
    out.push(node.props.renderInput({}).props.label);
  }
  (node.children || []).flat().forEach((child) => pickerLabels(child, out));
  return out;
};

test('the form shows the fields of the server and the sign-in method', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });

  const freshTree = Form({ onCancel() {}, suggestedName: 'trino' });
  const fresh = labels(freshTree);
  ['Connection Name', 'Server', 'Host', 'Port', 'Use HTTPS', 'Sign in with', 'Username'].forEach((label) =>
    assert.ok(fresh.includes(label), label),
  );
  assert.ok(!fresh.includes('Password'));
  assert.deepEqual(pickerLabels(freshTree), ['Catalog', 'Schema']);

  const galaxy = labels(
    Form({
      onCancel() {},
      connection: { id: '1', connection: { type: 'trino', name: 'g', server: 'starburst-galaxy', authType: 'password' } },
    }),
  );
  ['Username', 'Password', 'Verify the server certificate'].forEach((label) => assert.ok(galaxy.includes(label), label));

  const jwt = labels(
    Form({ onCancel() {}, connection: { id: '2', connection: { type: 'trino', name: 'j', https: true, authType: 'jwt' } } }),
  );
  assert.ok(jwt.includes('Token (JWT)'));
  assert.ok(!jwt.includes('Password'));
});

test('Presto offers no OAuth 2.0 sign-in', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: {} });
  const tree = Form({ onCancel() {}, connection: { id: '3', connection: { type: 'trino', name: 'p', server: 'presto', authType: 'oauth' } } });
  const texts = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    (node.children || []).flat().forEach((child) => (typeof child === 'string' ? texts.push(child) : walk(child)));
  };
  walk(tree);
  assert.ok(!texts.includes('OAuth 2.0 in the browser'));
  assert.ok(texts.includes('User name only (no password)'));
});

test('saving puts the login where dbt reads it (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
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
  await storeLogin(secure, {
    name: 'trino_local', authType: 'password', username: 'nuri', password: 'pw', token: 'old', catalog: 'hive', schema: 'sales',
  });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-trino_local': 'nuri',
    'db-password-trino_local': 'pw',
    'db-dbname-trino_local': 'hive',
    'db-schema-trino_local': 'sales',
  });
  // Switching to a token removes the old password.
  await storeLogin(secure, { name: 'trino_local', authType: 'jwt', username: '', token: 'tok', catalog: 'hive', schema: '' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-token-trino_local': 'tok',
    'db-dbname-trino_local': 'hive',
  });
  // An older Studio without the keystore hook: nothing to do, no error.
  await storeLogin(null, { name: 'x' });
});
