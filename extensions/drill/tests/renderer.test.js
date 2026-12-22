// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor } = require('../main.js').internals;

// What this extension's form and tile must show.
const expected = {
  id: 'drill',
  listDetails: [
    [{ host: 'h', port: 8047 }, 'h:8047'],
    [{ host: 'h', port: 8443, https: true }, 'h:8443 (https)'],
  ],
  envFields: [],
  envValues: [],
  freshLabels: ['Connection Name', 'Host', 'Port', 'Sign in with', 'Default schema', 'Use HTTPS'],
  listLabel: 'List schemas',
  loginConnection: { authType: 'form', https: true },
  storedFields: {},
  noPasswordAuth: 'none',
  defaultPort: 8047,
};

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

test(`defines rosetta-studio.${expected.id} with Studio's shared libraries`, () => {
  const { defined } = load();
  assert.equal(defined.id, `rosetta-studio.${expected.id}`);
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, without dbt', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(item.descriptor.capabilities.dbt, false);
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.ok(Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))));
  expected.listDetails.forEach(([conn, text]) => assert.equal(ui.listDetails(conn), text));
  assert.deepEqual([...ui.envFields], expected.envFields);
  expected.envValues.forEach(([conn, field, value]) => assert.equal(ui.envFieldValue(conn, field), value));
});

test('the form: fields of each sign-in, the list button and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: expected.id });
  expected.freshLabels.forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Password'));
  assert.ok(texts(fresh).includes(expected.listLabel));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const withLogin = Form({
    onCancel() {},
    connection: { id: '1', connection: { ...expected.loginConnection, type: expected.id, name: 'x', host: 'h' } },
  });
  ['User', 'Password'].forEach((label) => assert.ok(labels(withLogin).includes(label), label));
  assert.ok(labels(withLogin).some((label) => /Trust the server/.test(label)));
});

test('saving puts the login and fields in the Studio keystore', async () => {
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
  await storeLogin(secure, { ...expected.loginConnection, name: 'local', username: 'etl', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'etl', 'db-password-local': 'pw', ...expected.storedFields });
  // A sign-in without a password removes an old one.
  await storeLogin(secure, { ...expected.loginConnection, authType: expected.noPasswordAuth, name: 'local', username: 'etl', password: 'pw' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.type, expected.id);
  assert.equal(empty.port, expected.defaultPort);
  assert.equal(empty.password, '');
});

test('the sign-in options, the advanced fields and an empty connection', () => {
  const { module } = load();
  const { AUTH_OPTIONS, emptyConnection } = module.internals;
  assert.deepEqual([...AUTH_OPTIONS.map((option) => option.value)], ['none', 'form', 'basic']);
  assert.deepEqual([...AUTH_OPTIONS[1].fields.map((field) => field.name)], ['username', 'password']);
  const empty = emptyConnection('');
  assert.equal(empty.jdbcPort, 31010);
  assert.equal(empty.defaultSchema, '');
  assert.equal(empty.authType, 'none');
});

test('the logo is a plain original tile', () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8');
  assert.match(svg, /^<svg /);
  assert.match(svg, />DR</);
});
