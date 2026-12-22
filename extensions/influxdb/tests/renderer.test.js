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

test("defines rosetta-studio.influxdb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.influxdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and a neutral icon', () => {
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
  assert.equal(ui.listDetails({ url: 'http://h:8181', database: 'metrics' }), 'http://h:8181 · metrics');
  assert.equal(ui.listDetails({}), 'http://localhost:8181');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ url: 'h' }, 'dbname'), '');
});

test('the form shows the URL, API, language, token, database picker and Test', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'URL', 'API', 'Query language', 'Token', 'Database'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('User (InfluxDB 1.x)'));
  assert.ok(!labels(fresh).some((label) => /Skip TLS/.test(label)));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter/.test(text)));

  const v1 = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'influxdb', name: 'old', url: 'https://cloud.example.com', apiVersion: 'v1', database: 'b' } },
  });
  assert.ok(labels(v1).includes('User (InfluxDB 1.x)'));
  assert.ok(!labels(v1).includes('Query language'));
  assert.ok(labels(v1).some((label) => /Skip TLS/.test(label)));
});

test('saving keeps the settings of the chosen API and puts the token in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'local', apiVersion: 'v3', token: 'apiv3_x', username: 'ignored' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'apiv3_x' });
  await storeLogin(secure, { name: 'local', apiVersion: 'v1', token: 'pw', username: 'admin' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'pw', 'db-user-local': 'admin' });
  await storeLogin(secure, { name: 'local', apiVersion: 'v3', token: '' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.url, 'http://localhost:8181');
  assert.equal(empty.apiVersion, 'v3');
  assert.equal(empty.language, 'sql');
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', url: ' http://h:8181/ ', apiVersion: 'v3', language: 'influxql', token: ' t ', username: 'u', database: ' db ', trustServerCertificate: true }),
      ),
    ),
    { name: 'm', type: 'influxdb', url: 'http://h:8181', apiVersion: 'v3', language: 'influxql', token: 't', username: '', database: 'db', trustServerCertificate: false },
  );
  const v1 = normalize({ url: 'https://c.example.com', apiVersion: 'v1', language: 'sql', username: ' admin ', trustServerCertificate: true });
  assert.equal(v1.language, 'influxql');
  assert.equal(v1.username, 'admin');
  assert.equal(v1.trustServerCertificate, true);
  assert.equal(normalize({ url: 'h', apiVersion: 'odd', language: 'odd' }).apiVersion, 'v3');
  assert.equal(normalize({ url: 'h', language: 'odd' }).language, 'sql');
});
