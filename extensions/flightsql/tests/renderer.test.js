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

test("defines rosetta-studio.flightsql with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.flightsql');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, no dbt env fields', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, catalog: 'tpch' }), 'grpc://h:1234/tpch');
  assert.equal(ui.listDetails({ host: 'h', tls: true }), 'grpc+tls://h:31337');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'dbname'), '');
});

const formOf = (props) => {
  const { module } = load();
  let Form;
  module.activate({
    connections: {
      register: (item) => {
        Form = item.ui.Form;
      },
    },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  return Form(props);
};
const valuesOf = (tree) => {
  const values = {};
  walk(tree, (node) => node.props && node.props.label && (values[node.props.label] = node.props.value));
  return values;
};
const checkboxes = (tree) => {
  const out = [];
  walk(tree, (node) => node.props && node.props.control && out.push([node.props.label, node.props.control.props.checked]));
  return out;
};

test('the form: server, TLS off, user and password sign-in, catalog and schema, the note', () => {
  const fresh = formOf({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Sign-in', 'User', 'Password', 'Catalog', 'Schema'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Token'));
  assert.ok(!labels(fresh).includes('CA certificate file'), 'TLS settings show with TLS only');
  assert.ok(!labels(fresh).includes('Query timeout (seconds)'), 'advanced settings start hidden');
  assert.deepEqual(checkboxes(fresh), [['Use TLS (grpc+tls)', false]]);
  ['List catalogs', 'Advanced settings', 'Test Connection'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(texts(fresh).some((text) => /Arrow Flight SQL/.test(text) && /dbt-gizmosql/.test(text) && /Stop cancels/.test(text)));
  const values = valuesOf(fresh);
  assert.equal(values.Port, 31337);
  assert.equal(values.Host, 'localhost');
  assert.equal(values['Sign-in'], 'password');
});

test('the form of a saved TLS connection with a token', () => {
  const edited = formOf({
    onCancel() {},
    connection: {
      id: '1',
      connection: { type: 'flightsql', name: 'saved', host: 'x', tls: true, skipVerify: true, caFile: '/ca.pem', authType: 'token', token: 't', catalog: 'tpch', schema: 'sales' },
    },
  });
  assert.deepEqual(checkboxes(edited), [
    ['Use TLS (grpc+tls)', true],
    ['Skip certificate verification (self-signed test servers only)', true],
  ]);
  const values = valuesOf(edited);
  assert.equal(values.Token, 't');
  assert.equal(values['CA certificate file'], '/ca.pem');
  assert.equal(values.Catalog, 'tpch');
  assert.equal(values.Schema, 'sales');
  assert.ok(!labels(edited).includes('Password'));
});

test('saving puts the login of the chosen sign-in in the keystore; normalize fills in defaults', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, ADVANCED_FIELDS, AUTH_OPTIONS } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'local', authType: 'password', username: 'ada', password: 'pw', token: 'old' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'ada', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', authType: 'token', username: 'ada', token: 'tok' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'tok' });
  await storeLogin(secure, { name: 'local', authType: 'none' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'flightsql', name: 'x', host: 'localhost', port: 31337, tls: false, skipVerify: false, caFile: '', authType: 'password',
    username: '', password: '', token: '', catalog: '', schema: '', queryTimeout: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' grpc+tls://h ', port: '', tls: false, skipVerify: true, caFile: '/ca', authType: 'password', username: ' u ', password: 'p', token: 't', catalog: ' c ', schema: ' s ', queryTimeout: '30' }))),
    { name: 'n', type: 'flightsql', host: 'h', port: 31337, tls: false, skipVerify: false, caFile: '', authType: 'password', username: 'u', password: 'p', token: '', catalog: 'c', schema: 's', queryTimeout: 30 },
  );
  assert.equal(normalize({ authType: 'odd' }).authType, 'password');
  assert.equal(normalize({ tls: true, skipVerify: true }).skipVerify, true);
  assert.equal(normalize({ queryTimeout: '0' }).queryTimeout, '');
  assert.deepEqual([...ADVANCED_FIELDS.map((field) => field.label)], ['Query timeout (seconds)']);
  assert.deepEqual([...AUTH_OPTIONS.map((option) => option.value)], ['password', 'token', 'none']);
});
