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

test("defines rosetta-studio.exasol with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.exasol');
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
  assert.equal(ui.listDetails({ host: 'h', port: 8563, schema: 'DEMO' }), 'h:8563/DEMO');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:8563/');
  assert.deepEqual([...ui.envFields], ['schema']);
  assert.equal(ui.envFieldValue({ schema: 'SALES' }, 'schema'), 'SALES');
  assert.equal(ui.envFieldValue({}, 'schema'), '');
  assert.equal(ui.envFieldValue({ schema: 'SALES' }, 'dbname'), '');
});

test('the form shows the server fields, the schema picker, TLS and the advanced fields', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });

  const fresh = Form({ onCancel() {}, suggestedName: 'exa' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Schema', 'Advanced settings'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  // Encryption is on and the certificate check off for a new connection.
  assert.ok(labels(fresh).some((label) => /^Encrypt the connection/.test(label)));
  assert.ok(labels(fresh).some((label) => /^Verify the server certificate/.test(label)));
  assert.ok(!labels(fresh).includes('Certificate fingerprint'));
  assert.ok(texts(fresh).includes('List schemas'));

  // A saved connection with advanced settings opens with them shown.
  const pinned = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'exasol', name: 'prod', host: 'x', schema: 'S', fingerprint: 'AB', encryption: true } },
  });
  assert.ok(labels(pinned).includes('Certificate fingerprint'));
  assert.ok(labels(pinned).includes('Schemas in the Data tree'));

  // Without encryption there is no certificate to check or pin.
  const plain = Form({
    onCancel() {},
    connection: { id: '2', connection: { type: 'exasol', name: 'old', host: 'x', schema: 'S', schemaFilter: 'A', encryption: false } },
  });
  assert.ok(!labels(plain).some((label) => /^Verify the server certificate/.test(label)));
  assert.ok(!labels(plain).includes('Certificate fingerprint'));
  assert.ok(labels(plain).includes('Schemas in the Data tree'));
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
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'sys', password: 'exasol', schema: 'DEMO' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'sys',
    'db-password-local': 'exasol',
    'db-schema-local': 'DEMO',
  });
  await storeLogin(secure, { name: 'local', username: 'sys', password: '', schema: '' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.has('db-schema-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.port, 8563);
  assert.equal(empty.username, 'sys');
  assert.equal(empty.encryption, true);
  assert.equal(empty.verifyCertificate, false);
});
