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
  // An Autocomplete's label is in its renderInput.
  walk(node, (n) => n.props && typeof n.props.renderInput === 'function' && out.push(n.props.renderInput({}).props.label));
  return out;
};
const texts = (node) => {
  const out = [];
  walk(node, (n) => (n.children || []).flat().forEach((c) => typeof c === 'string' && out.push(c)));
  return out;
};

const formOf = (module) => {
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } }, ipc: { invoke: async () => ({ ok: true, items: [] }) } });
  return Form;
};

test("defines rosetta-studio.couchbase with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.couchbase');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and the logo as its icon', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', queryPort: 28093 }), 'http://h:28093');
  assert.equal(ui.listDetails({ host: 'h', ssl: true, bucket: 'demo', scope: 'travel' }), 'https://h:18093 · demo.travel');
  assert.deepEqual([...ui.envFields], []);
});

test('the form shows the server, ports, login, bucket picker and Test Connection', () => {
  const { module } = load();
  const Form = formOf(module);
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Query port', 'Management port', 'User', 'Password', 'Bucket (optional)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Scope (optional)'));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(labels(fresh).some((label) => /request_plus/.test(label)));
  assert.ok(texts(fresh).includes('List buckets'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter/.test(text)));
});

test('a saved connection with a bucket and TLS shows the scope picker and the certificate choice', () => {
  const { module } = load();
  const Form = formOf(module);
  const edit = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'couchbase', name: 'cb', host: 'x', ssl: true, bucket: 'demo', username: 'u' } },
  });
  assert.ok(labels(edit).includes('Scope (optional)'));
  assert.ok(texts(edit).includes('List scopes'));
  assert.ok(labels(edit).some((label) => /Trust the server/.test(label)));
});

test('normalize trims, fills the ports for TLS and drops a scope without a bucket', () => {
  const { module } = load();
  const { normalize, emptyConnection } = module.internals;
  const empty = emptyConnection('x');
  assert.equal(empty.queryPort, 8093);
  assert.equal(empty.managementPort, 8091);
  assert.equal(empty.username, 'Administrator');
  assert.equal(empty.requestPlus, true);
  const plain = JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' http://cb.local:8091/ui ', username: ' u ', password: 'p', bucket: '', scope: 's', trustServerCertificate: true })));
  assert.deepEqual(plain, {
    name: 'n', type: 'couchbase', host: 'cb.local', ssl: false, trustServerCertificate: false, managementPort: 8091, queryPort: 8093,
    username: 'u', password: 'p', bucket: '', scope: '', requestPlus: true,
  });
  const tls = normalize({ host: 'h', ssl: true, trustServerCertificate: true, queryPort: '', managementPort: '', bucket: ' demo ', scope: ' travel ', requestPlus: false });
  assert.equal(tls.queryPort, 18093);
  assert.equal(tls.managementPort, 18091);
  assert.equal(tls.trustServerCertificate, true);
  assert.equal(tls.bucket, 'demo');
  assert.equal(tls.scope, 'travel');
  assert.equal(tls.requestPlus, false);
});

test('saving puts the user and password in the keystore', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'Administrator', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'Administrator', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'Administrator', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'Administrator' });
  await storeLogin(null, { name: 'local' });
});
