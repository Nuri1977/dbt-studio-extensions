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

test("defines rosetta-studio.greptimedb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.greptimedb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, and no dbt env fields', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 4012, database: 'demo' }), 'h:4012/demo');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:4002/public');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ database: 'demo' }, 'schema'), '');
});

test('the form shows the server fields, the database picker, TLS and the time-series help', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Database', 'Use TLS (GreptimeCloud needs it)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  const words = texts(fresh);
  assert.ok(words.includes('List databases'));
  assert.ok(words.includes('Test Connection'));
  assert.ok(words.some((t) => /no dbt profile/.test(t)));
  assert.ok(words.some((t) => /RANGE '10m' FROM cpu_metrics ALIGN '5m' BY \(host\)/.test(t)));
  assert.ok(words.some((t) => /^PromQL: TQL EVAL/.test(t)));
  assert.ok(words.some((t) => /TIME INDEX/.test(t)));

  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'greptimedb', name: 'cloud', host: 'x', database: 'd', ssl: true } },
  });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
});

test('saving puts the login in the keystore; defaults and normalizing', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'greptime_user', password: 'pw', database: 'demo' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'greptime_user', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.type, 'greptimedb');
  assert.equal(empty.port, 4002);
  assert.equal(empty.username, '');
  assert.equal(empty.database, 'public');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' u ', database: ' ', ssl: false, trustServerCertificate: true }))),
    { name: 'm', type: 'greptimedb', host: 'h', port: 4002, username: 'u', database: 'public', ssl: false, trustServerCertificate: false },
  );
});
