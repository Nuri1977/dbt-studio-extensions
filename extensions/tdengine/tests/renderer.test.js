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

test("defines rosetta-studio.tdengine with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.tdengine');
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
  assert.equal(ui.listDetails({ host: 'h', port: 26041, database: 'demo' }), 'h:26041/demo');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:6041');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the server fields, HTTPS, the sign-in and the database list', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Use HTTPS', 'Sign-in'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(labels(fresh).some((label) => /Show subtables/.test(label)));
  assert.ok(!labels(fresh).includes('Token'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /TDengine SQL/.test(text) && /no dbt adapter/.test(text)));

  const open = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'tdengine', name: 'dev', host: 'x', ssl: true } } });
  assert.ok(labels(open).some((label) => /Trust the server/.test(label)));

  const cloud = Form({ onCancel() {}, connection: { id: '3', connection: { type: 'tdengine', name: 'c', host: 'x', authType: 'token' } } });
  assert.ok(labels(cloud).includes('Token'));
  assert.ok(!labels(cloud).includes('Password'));
});

test('saving trims the fields and puts the login in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'root', password: 'taosdata' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'taosdata' });
  await storeLogin(secure, { name: 'local', username: 'root', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root' });
  await storeLogin(secure, { name: 'cloud', authType: 'token', username: '', token: 'tok' });
  assert.equal(store.get('db-password-cloud'), 'tok');
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 6041);
  assert.equal(empty.authType, 'basic');
  assert.equal(empty.username, 'root');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' http://td.local/ ', port: '', username: ' ', password: 'pw', token: 'x', ssl: false, trustServerCertificate: true, database: ' demo ' }))),
    { name: 'm', type: 'tdengine', host: 'td.local', port: 6041, ssl: false, trustServerCertificate: false, authType: 'basic', username: 'root', password: 'pw', token: '', database: 'demo', showSubtables: false },
  );
  const tls = normalize({ host: 'h', port: '26041', ssl: true, trustServerCertificate: true, authType: 'token', token: ' t ', password: 'pw' });
  assert.equal(tls.port, 26041);
  assert.equal(tls.token, 't');
  assert.equal(tls.password, '');
  assert.equal(tls.trustServerCertificate, true);
});
