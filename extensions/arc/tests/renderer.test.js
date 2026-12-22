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
  id: 'arc',
  listDetails: [
    [{ host: 'h', port: 8000 }, 'h:8000'],
    [{ host: 'h', port: 8443, https: true, database: 'telemetry' }, 'h:8443/telemetry (https)'],
  ],
  envFields: [],
  envValues: [],
  freshLabels: ['Connection Name', 'Host', 'Port', 'Sign in with', 'API token', 'Database', 'Use HTTPS'],
  listLabel: 'List databases',
  defaultPort: 8000,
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

test('the form: the token field, the database picker and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: expected.id });
  expected.freshLabels.forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Password'));
  assert.ok(texts(fresh).includes(expected.listLabel));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const noAuth = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: expected.id, name: 'x', host: 'h', authType: 'none', https: true } },
  });
  assert.ok(!labels(noAuth).includes('API token'));
  assert.ok(labels(noAuth).some((label) => /Trust the server/.test(label)));
});

test('saving puts the token in the Studio keystore, and a sign-in without one removes it', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { authType: 'token', name: 'local', token: 'abc' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'abc' });
  await storeLogin(secure, { authType: 'none', name: 'local', token: 'abc' });
  assert.equal(store.has('db-token-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.type, expected.id);
  assert.equal(empty.port, expected.defaultPort);
  assert.equal(empty.authType, 'token');
  assert.equal(empty.token, '');
});
