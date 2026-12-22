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

test("defines rosetta-studio.saphana with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.saphana');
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
  assert.equal(ui.listDetails({ host: 'h', port: 39041, schema: 'SALES' }), 'h:39041/SALES');
  assert.equal(ui.listDetails({ host: 'h', username: 'dbadmin' }), 'h:443/DBADMIN');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'HXE' }, 'dbname'), 'HXE');
  assert.equal(ui.envFieldValue({}, 'dbname'), 'H00');
  assert.equal(ui.envFieldValue({ schema: 'SALES' }, 'schema'), 'SALES');
  assert.equal(ui.envFieldValue({ username: 'dbt_user' }, 'schema'), 'DBT_USER');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the server fields, the schema picker and TLS', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Database (tenant)', 'Schema', 'Use TLS (on for SAP HANA Cloud)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  // TLS is on for a new connection (SAP HANA Cloud), so the trust box shows.
  assert.ok(labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List schemas'));
  assert.ok(texts(fresh).includes('Test Connection'));

  const express = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'saphana', name: 'hxe', host: 'localhost', port: 39041, ssl: false } },
  });
  assert.ok(!labels(express).some((label) => /Trust the server/.test(label)));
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
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  const saved = { name: 'cloud', username: 'DBADMIN', password: 'pw', database: '', schema: '' };
  await storeLogin(secure, saved);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-cloud': 'DBADMIN',
    'db-password-cloud': 'pw',
    'db-dbname-cloud': 'H00',
    'db-schema-cloud': 'DBADMIN',
  });
  await storeLogin(secure, { ...saved, password: '', database: 'HXE', schema: 'SALES' });
  assert.equal(store.has('db-password-cloud'), false);
  assert.equal(store.get('db-dbname-cloud'), 'HXE');
  assert.equal(store.get('db-schema-cloud'), 'SALES');
  await storeLogin(null, { name: 'cloud' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 443);
  assert.equal(empty.ssl, true);
  assert.equal(empty.schema, '');
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', host: ' h ', port: '', username: ' SYSTEM ', database: ' HXE ', schema: ' S ', ssl: false, trustServerCertificate: true }),
      ),
    ),
    { name: 'm', type: 'saphana', host: 'h', port: 443, username: 'SYSTEM', database: 'HXE', schema: 'S', ssl: false, trustServerCertificate: false },
  );
});
