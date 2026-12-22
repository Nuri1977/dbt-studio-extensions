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

test("defines rosetta-studio.parseable with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.parseable');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and its own icon', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 28000, timeRange: '24h' }), 'http://h:28000 (24h)');
  assert.equal(ui.listDetails({ host: 'h', ssl: true, basePath: '/logs' }), 'https://h:8000/logs (7d)');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the server fields, TLS, the sign-in, the time window and the stream list', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Base path (optional)', 'User', 'Password', 'Time window'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(labels(fresh).some((label) => /^Use HTTPS/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List log streams'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).includes('Last 7 days'));
  assert.ok(texts(fresh).includes('All events (since 1970)'));
  assert.ok(texts(fresh).some((text) => /time window/.test(text) && /no dbt adapter/.test(text)));

  const open = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'parseable', name: 'dev', host: 'x', ssl: true } } });
  assert.ok(labels(open).some((label) => /Trust the server/.test(label)));
});

test('the time windows match the main half', () => {
  const { module } = load();
  const { TIME_RANGES } = require('../main.js').internals;
  assert.deepEqual([...module.internals.TIME_RANGE_OPTIONS.map((o) => o.value)], [...TIME_RANGES]);
});

test('saving normalizes the form and puts the login in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'admin', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'admin', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'admin', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'admin' });
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 8000);
  assert.equal(empty.basePath, '');
  assert.equal(empty.timeRange, '7d');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' http://logs.local/ ', port: '', username: ' admin ', password: 'pw', ssl: false, trustServerCertificate: true, timeRange: 'yesterday' }))),
    { name: 'm', type: 'parseable', host: 'logs.local', port: 8000, basePath: '', ssl: false, trustServerCertificate: false, username: 'admin', password: 'pw', timeRange: '7d' },
  );
  const open = normalize({ name: 'o', host: 'h', port: '28000', basePath: ' /logs ', username: 'u', password: 'p', ssl: true, trustServerCertificate: true, timeRange: 'all' });
  assert.equal(open.port, 28000);
  assert.equal(open.basePath, '/logs');
  assert.equal(open.timeRange, 'all');
  assert.equal(open.trustServerCertificate, true);
});
