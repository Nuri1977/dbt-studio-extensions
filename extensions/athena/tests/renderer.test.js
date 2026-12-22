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

test("defines rosetta-studio.athena with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.athena');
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
  assert.equal(ui.listDetails({ region: 'eu-central-1', workgroup: 'wg', database: 'sales' }), 'eu-central-1 / wg / AwsDataCatalog.sales');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ catalog: 'AwsDataCatalog', database: 'sales' }, 'dbname'), 'awsdatacatalog');
  assert.equal(ui.envFieldValue({ database: 'sales' }, 'schema'), 'sales');
  assert.equal(ui.envFieldValue({}, 'schema'), 'default');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the sign-in fields of the chosen way', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'athena' });
  ['Connection Name', 'Region', 'Workgroup', 'Query result location', 'Sign in with', 'Access key ID', 'Secret access key', 'Data catalog', 'Database', 'Endpoint (optional)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.equal(labels(fresh).includes('AWS profile'), false);
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));
  const profile = Form({ onCancel() {}, connection: { id: 'c1', connection: { type: 'athena', name: 'p', region: 'us-east-1', authType: 'profile', profile: 'work' } } });
  assert.ok(labels(profile).includes('AWS profile'));
  assert.equal(labels(profile).includes('Access key ID'), false);
  const env = Form({ onCancel() {}, connection: { id: 'c2', connection: { type: 'athena', name: 'e', region: 'us-east-1', authType: 'environment' } } });
  assert.equal(labels(env).includes('Access key ID'), false);
  assert.equal(labels(env).includes('AWS profile'), false);
});

test('saving puts the login and the database where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'AKIA1', password: 'secret', catalog: 'AwsDataCatalog', database: 'sales' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'AKIA1',
    'db-password-local': 'secret',
    'db-dbname-local': 'awsdatacatalog',
    'db-schema-local': 'sales',
  });
  await storeLogin(secure, { name: 'local', username: '', password: '', database: 'sales' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.has('db-user-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.region, 'us-east-1');
  assert.equal(empty.workgroup, 'primary');
  assert.equal(empty.catalog, 'AwsDataCatalog');
  assert.equal(empty.authType, 'keys');

  const keys = normalize({ name: 'k', region: ' eu-west-1 ', workgroup: '', username: ' AKIA ', password: 's', profile: 'x', database: '' });
  assert.equal(keys.region, 'eu-west-1');
  assert.equal(keys.workgroup, 'primary');
  assert.equal(keys.database, 'default');
  assert.equal(keys.username, 'AKIA');
  assert.equal(keys.profile, '');
  const profile = normalize({ name: 'p', region: 'us-east-1', authType: 'profile', profile: ' work ', username: 'AKIA', password: 's' });
  assert.equal(profile.profile, 'work');
  assert.equal(profile.username, '');
  assert.equal(profile.password, '');
});
