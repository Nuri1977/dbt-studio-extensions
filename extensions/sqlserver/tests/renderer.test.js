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

test('defines rosetta-studio.sqlserver with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.sqlserver');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/png;base64,/);
  assert.equal(ui.listDetails({ host: 'h', port: 1433, database: 'db', schema: 'dbo' }), 'h:1433/db (dbo)');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'sales' }, 'dbname'), 'sales');
  assert.equal(ui.envFieldValue({ schema: 'dbo' }, 'schema'), 'dbo');
});

test('the form shows the fields of the sign-in method', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } } });

  const fresh = labels(Form({ onCancel() {}, suggestedName: 'sql' }));
  ['Connection Name', 'Host', 'Port', 'Database', 'Schema', 'Sign in with', 'Username', 'Password'].forEach((label) =>
    assert.ok(fresh.includes(label), label),
  );
  assert.ok(!fresh.includes('Client secret'));

  const principal = labels(
    Form({
      onCancel() {},
      connection: {
        id: '1',
        connection: { type: 'sqlserver', name: 'az', host: 'x.database.windows.net', authType: 'entra-service-principal' },
      },
    }),
  );
  ['Tenant ID', 'Client ID', 'Client secret'].forEach((label) => assert.ok(principal.includes(label), label));
  assert.ok(!principal.includes('Username'));

  const fallback = labels(
    Form({ onCancel() {}, connection: { id: '2', connection: { type: 'sqlserver', name: 'mi', authType: 'entra-default' } } }),
  );
  assert.ok(fallback.includes('Managed identity client ID'));
  assert.ok(!fallback.includes('Password'));
});

test('saving puts the user name and password where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'sa', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'sa', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'sa', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'sa' });
  await storeLogin(null, { name: 'local' });
});
