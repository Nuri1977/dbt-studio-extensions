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

test("defines rosetta-studio.flink with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.flink');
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
  assert.equal(ui.listDetails({ host: 'h', port: 9083, catalog: 'hive', database: 'demo', mode: 'streaming' }), 'h:9083/hive.demo (streaming)');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:8083/default_catalog.default_database (batch)');
});

test('the form shows the gateway fields, catalog and database pickers, mode, row limit and init SQL', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User (optional)', 'Password (optional)', 'Catalog', 'Database', 'Execution mode', 'Row limit', 'Session init SQL'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(!labels(fresh).includes('Streaming time limit (seconds)'));
  assert.ok(texts(fresh).includes('List catalogs'));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Batch'));
  assert.ok(texts(fresh).includes('Streaming'));
  assert.ok(texts(fresh).includes('Test Connection'));

  const streaming = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'flink', name: 's', host: 'x', mode: 'streaming', ssl: true } },
  });
  assert.ok(labels(streaming).includes('Streaming time limit (seconds)'));
  assert.ok(labels(streaming).some((label) => /Trust the server/.test(label)));
});

test('saving keeps an optional login in the keystore and fills in the defaults', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'proxy', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'proxy', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 8083);
  assert.equal(empty.mode, 'batch');
  assert.equal(empty.maxRows, 1000);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', catalog: ' ', database: ' demo ', mode: 'x', maxRows: '25.7', streamSeconds: '', initSql: 'CREATE DATABASE d', ssl: false, trustServerCertificate: true }))),
    {
      name: 'm',
      type: 'flink',
      host: 'h',
      port: 8083,
      username: '',
      catalog: 'default_catalog',
      database: 'demo',
      mode: 'batch',
      maxRows: 25,
      streamSeconds: 30,
      initSql: 'CREATE DATABASE d',
      ssl: false,
      trustServerCertificate: false,
    },
  );
});
