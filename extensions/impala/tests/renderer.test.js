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
  // The schema picker draws its text field through renderInput.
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

test("defines rosetta-studio.impala with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.impala');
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
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.png'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', port: 21050, schema: 'demo' }), 'h:21050/demo');
  assert.equal(ui.listDetails({ host: 'h', transport: 'http', port: 28000, schema: 's' }), 'h:28000/s (http)');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ schema: 'sales' }, 'dbname'), 'sales');
  assert.equal(ui.envFieldValue({}, 'schema'), 'default');
});

test('the form: transport, sign-in fields, schema picker and TLS', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });

  const fresh = Form({ onCancel() {}, suggestedName: 'impala' });
  ['Connection Name', 'Host', 'Port', 'Transport', 'Sign in with', 'User', 'Schema', 'Use TLS'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Password'));
  assert.ok(!labels(fresh).includes('HTTP path'));
  assert.ok(texts(fresh).includes('List schemas'));
  assert.ok(texts(fresh).some((text) => /pip install dbt-impala/.test(text)));

  const ldap = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'impala', name: 'x', host: 'h', authType: 'ldap', ssl: true } } });
  assert.ok(labels(ldap).includes('Password'));
  assert.ok(labels(ldap).some((label) => /Trust the server/.test(label)));

  const http = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'impala', name: 'x', host: 'h', transport: 'http', authType: 'jwt' } },
  });
  assert.ok(labels(http).includes('HTTP path'));
  assert.ok(labels(http).includes('JSON Web Token'));
  assert.ok(!labels(http).includes('User'));
  assert.ok(texts(http).some((text) => /dbt-impala/.test(text)));
});

test('saving puts the login and the schema where dbt reads them (Studio keystore)', async () => {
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
  await storeLogin(secure, { name: 'local', authType: 'ldap', username: 'etl', password: 'pw', schema: 'demo' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'etl',
    'db-password-local': 'pw',
    'db-dbname-local': 'demo',
    'db-schema-local': 'demo',
  });
  // The default sign-in sends no password: an old one is removed.
  await storeLogin(secure, { name: 'local', authType: 'nosasl', username: 'etl', password: 'pw', schema: 'demo' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(secure, { name: 'local', authType: 'jwt', token: 'dapi', schema: 'demo' });
  assert.equal(store.get('db-token-local'), 'dapi');
  assert.equal(store.has('db-user-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.port, 21050);
  assert.equal(empty.transport, 'binary');
  assert.equal(empty.authType, 'nosasl');
  assert.equal(empty.schema, 'default');
});
