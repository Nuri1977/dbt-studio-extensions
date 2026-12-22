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
  // btoa is there in Studio's renderer, as in any browser.
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window, btoa });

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

test("defines rosetta-studio.elasticsearch with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.elasticsearch');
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
  assert.equal(ui.listDetails({ host: 'h', port: 9201 }), 'http://h:9201');
  assert.equal(ui.listDetails({ host: 'h', ssl: true }), 'https://h:9200');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the server fields, TLS, the sign-in choice and the index list', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Sign in with', 'User', 'Password'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(labels(fresh).some((label) => /^Use HTTPS/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(!labels(fresh).includes('API key'));
  assert.ok(texts(fresh).includes('List indices'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no maintained dbt adapter/.test(text)));

  const keyed = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'elasticsearch', name: 'cloud', host: 'x', ssl: true, authType: 'apikey', apiKey: 'k' } },
  });
  assert.ok(labels(keyed).includes('API key'));
  assert.ok(!labels(keyed).includes('Password'));
  assert.ok(labels(keyed).some((label) => /Trust the server/.test(label)));

  const open = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'elasticsearch', name: 'dev', host: 'x', authType: 'none' } } });
  assert.ok(!labels(open).includes('User'));
});

test('saving keeps only the chosen sign-in and puts its secret in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, encodeApiKey } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'local', authType: 'basic', username: 'elastic', password: 'pw', apiKey: 'old' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'elastic', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', authType: 'apikey', username: 'elastic', password: 'pw', apiKey: 'a2V5' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-local': 'a2V5' });
  await storeLogin(secure, { name: 'local', authType: 'none' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 9200);
  assert.equal(empty.authType, 'basic');
  assert.equal(empty.username, 'elastic');
  assert.equal(empty.ssl, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' https://es.local/ ', port: '', authType: 'basic', username: ' elastic ', password: 'pw', apiKey: 'left', ssl: false, trustServerCertificate: true }))),
    { name: 'm', type: 'elasticsearch', host: 'es.local', port: 9200, ssl: false, trustServerCertificate: false, authType: 'basic', username: 'elastic', password: 'pw', apiKey: '' },
  );
  const keyed = normalize({ name: 'k', host: 'h', authType: 'apikey', username: 'u', password: 'p', apiKey: 'id1:secret', ssl: true, trustServerCertificate: true });
  assert.equal(keyed.apiKey, Buffer.from('id1:secret').toString('base64'));
  assert.equal(keyed.username, '');
  assert.equal(keyed.password, '');
  assert.equal(keyed.trustServerCertificate, true);
  assert.equal(normalize({ host: 'h', authType: 'odd' }).authType, 'none');
  assert.equal(encodeApiKey('abc'), 'abc');
});
