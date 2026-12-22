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

test("defines rosetta-studio.ignite with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.ignite');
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
  assert.equal(ui.listDetails({ host: 'h', port: 20800 }), 'h:20800/PUBLIC');
  assert.equal(ui.listDetails({ host: 'h', ssl: true, schema: 'SALES' }), 'h:10800/SALES (TLS)');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the server fields, TLS, the sign-in choice, the schema and the pickers', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Sign in with', 'Schema'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(labels(fresh).some((label) => /^Use TLS/.test(label)));
  assert.ok(labels(fresh).some((label) => /SYS system views/.test(label)));
  // A new connection has no sign-in and no TLS, like the Docker image.
  assert.ok(!labels(fresh).includes('User'));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List schemas'));
  assert.ok(texts(fresh).includes('List caches'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /thin client protocol/.test(text) && /no maintained dbt adapter/.test(text)));

  const open = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'ignite', name: 'dev', host: 'x', authType: 'basic', ssl: true } } });
  assert.ok(labels(open).includes('User'));
  assert.ok(labels(open).includes('Password'));
  assert.ok(labels(open).some((label) => /Trust the server/.test(label)));
});

test('saving keeps only the chosen sign-in and puts the login in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, AUTH_OPTIONS } = module.internals;
  assert.deepEqual([...AUTH_OPTIONS.map((o) => o.value)], ['none', 'basic']);
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', authType: 'basic', username: 'ignite', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'ignite', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', authType: 'none', username: 'ignite', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 10800);
  assert.equal(empty.schema, 'PUBLIC');
  assert.equal(empty.authType, 'none');
  assert.equal(empty.ssl, false);
  assert.equal(empty.showSystemViews, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' tcp://ignite.local/ ', port: '', authType: 'basic', username: ' ignite ', password: 'pw', ssl: false, trustServerCertificate: true, schema: ' ' }))),
    { name: 'm', type: 'ignite', host: 'ignite.local', port: 10800, schema: 'PUBLIC', showSystemViews: false, ssl: false, trustServerCertificate: false, authType: 'basic', username: 'ignite', password: 'pw' },
  );
  const open = normalize({ name: 'o', host: 'h', port: '20800', schema: ' SALES ', authType: 'none', username: 'u', password: 'p', ssl: true, trustServerCertificate: true, showSystemViews: 1 });
  assert.equal(open.port, 20800);
  assert.equal(open.schema, 'SALES');
  assert.equal(open.username, '');
  assert.equal(open.password, '');
  assert.equal(open.trustServerCertificate, true);
  assert.equal(open.showSystemViews, true);
  assert.equal(normalize({ host: 'h', authType: 'kerberos' }).authType, 'none');
});
