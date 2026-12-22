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

const labels = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (node.props && node.props.label) out.push(node.props.label);
  (node.children || []).flat().forEach((child) => labels(child, out));
  return out;
};

const formOf = (module) => {
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });
  return Form;
};

test("defines rosetta-studio.fabric with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.fabric');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml/);
  assert.equal(
    ui.listDetails({ host: 'abc.datawarehouse.fabric.microsoft.com', database: 'wh', schema: 'dbo', workspace: 'Sales' }),
    'Sales / wh (dbo) on abc',
  );
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'sales_wh' }, 'dbname'), 'sales_wh');
  assert.equal(ui.envFieldValue({ schema: 'dbo' }, 'schema'), 'dbo');
});

test('a new form opens on browser sign-in with the warehouse finder', () => {
  const { module } = load();
  const Form = formOf(module);
  const fresh = labels(Form({ onCancel() {}, suggestedName: 'fabric' }));
  ['Connection Name', 'Sign in with', 'Account', 'Tenant ID', 'Workspace', 'SQL connection string', 'Warehouse', 'Schema'].forEach(
    (label) => assert.ok(fresh.includes(label), label),
  );
  assert.ok(!fresh.includes('Client secret'));
  assert.ok(!fresh.includes('Password'));
});

test('the form shows the fields of the sign-in method', () => {
  const { module } = load();
  const Form = formOf(module);
  const of = (authType) =>
    labels(Form({ onCancel() {}, connection: { id: '1', connection: { type: 'fabric', name: 'f', host: 'h', database: 'd', authType } } }));
  const sp = of('entra-service-principal');
  ['Tenant ID', 'Client ID', 'Client secret'].forEach((label) => assert.ok(sp.includes(label), label));
  assert.ok(!sp.includes('Account'));
  const cli = of('entra-cli');
  assert.ok(cli.includes('Tenant ID'));
  assert.ok(!cli.includes('Client ID'));
  assert.ok(of('entra-default').includes('Managed identity client ID'));
  const pw = of('entra-password');
  ['User', 'Password'].forEach((label) => assert.ok(pw.includes(label), label));
});

test('saving puts the login, warehouse and schema where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'fab', username: 'client-id', password: 'secret', database: 'wh', schema: 'dbo' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-fab': 'client-id',
    'db-password-fab': 'secret',
    'db-dbname-fab': 'wh',
    'db-schema-fab': 'dbo',
  });
  // Browser sign-in keeps no secret.
  await storeLogin(secure, { name: 'fab', username: '', password: '', database: 'wh', schema: 'dbo' });
  assert.deepEqual(Object.fromEntries(store), { 'db-dbname-fab': 'wh', 'db-schema-fab': 'dbo' });
  await storeLogin(null, { name: 'fab' });
});
