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

test("defines rosetta-studio.kusto with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.kusto');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and the extension mark', () => {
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
  assert.equal(ui.listDetails({ clusterUrl: 'http://localhost:28084', database: 'demo' }), 'http://localhost:28084 / demo');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'x'), '');
});

test('the form shows the cluster, the database list, the sign-in choice and its fields', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Cluster URL', 'Database', 'Sign in with'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Access token'));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Advanced settings'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter for Kusto/.test(text)));

  const app = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'kusto', name: 'prod', clusterUrl: 'https://c.kusto.windows.net', database: 'd', authType: 'app' } } });
  ['Tenant', 'Client ID', 'Client secret'].forEach((label) => assert.ok(labels(app).includes(label), label));
  const token = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'kusto', name: 't', clusterUrl: 'x', authType: 'token' } } });
  assert.ok(labels(token).includes('Access token'));
  assert.ok(!labels(token).includes('Client secret'));
});

test('saving keeps the cluster base and only the chosen sign-in, and puts its secret in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, splitClusterUrl } = module.internals;
  const store = new Map();
  const secure = {
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'p', authType: 'app', password: 'sec', token: 'old' });
  assert.deepEqual(Object.fromEntries(store), { 'db-password-p': 'sec' });
  await storeLogin(secure, { name: 'p', authType: 'token', token: 'tok', password: 'sec' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-p': 'tok' });
  await storeLogin(secure, { name: 'p', authType: 'none' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'p' });

  const empty = emptyConnection('x');
  assert.equal(empty.clusterUrl, 'http://localhost:8080');
  assert.equal(empty.database, 'NetDefaultDB');
  assert.equal(empty.authType, 'none');
  assert.deepEqual({ ...splitClusterUrl('help.kusto.windows.net/Samples', '') }, { clusterUrl: 'https://help.kusto.windows.net', database: 'Samples' });
  assert.deepEqual({ ...splitClusterUrl('http://localhost:28084/', 'demo') }, { clusterUrl: 'http://localhost:28084', database: 'demo' });

  const saved = normalize({ name: 'n', clusterUrl: ' https://c.kusto.windows.net/ ', database: ' demo ', authType: 'token', token: 'Bearer abc', password: 'left', tenantId: 'left', queryTimeout: '45' });
  assert.equal(saved.clusterUrl, 'https://c.kusto.windows.net');
  assert.equal(saved.database, 'demo');
  assert.equal(saved.token, 'abc');
  assert.equal(saved.password, '');
  assert.equal(saved.tenantId, '');
  assert.equal(saved.queryTimeout, 45);
  const cli = normalize({ name: 'c', clusterUrl: 'c', authType: 'azcli', tenantId: ' t ', azPath: ' /usr/bin/az ', queryTimeout: '0' });
  assert.equal(cli.tenantId, 't');
  assert.equal(cli.azPath, '/usr/bin/az');
  assert.equal(cli.queryTimeout, '');
  assert.equal(normalize({ clusterUrl: 'x', authType: 'odd' }).authType, 'none');
});
