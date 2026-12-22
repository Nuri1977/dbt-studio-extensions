// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor, EMULATOR_KEY } = require('../main.js').internals;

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

test("defines rosetta-studio.cosmosdb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.cosmosdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and the logo as its icon', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ endpoint: 'http://localhost:8081/' }), 'http://localhost:8081');
  assert.equal(ui.listDetails({ endpoint: 'https://a.documents.azure.com:443/', database: 'demo' }), 'https://a.documents.azure.com:443 · demo');
  assert.deepEqual([...ui.envFields], []);
});

test('the form shows the endpoint, key, emulator button, database picker and Test Connection', () => {
  const { module } = load();
  const Form = formOf(module);
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Endpoint URI', 'Account key', 'Database (optional)'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).some((label) => /self-signed/.test(label)));
  assert.ok(texts(fresh).includes("Use the emulator's key"));
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no maintained dbt adapter/.test(text)));
  const tls = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'cosmosdb', name: 'e', endpoint: 'https://localhost:8081/', accountKey: 'k' } } });
  assert.ok(labels(tls).some((label) => /self-signed/.test(label)));
  const plain = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'cosmosdb', name: 'e', endpoint: 'http://localhost:8081/', accountKey: 'k' } } });
  assert.ok(!labels(plain).some((label) => /self-signed/.test(label)));
});

test('normalize trims, adds https:// and drops the certificate choice over http', () => {
  const { module } = load();
  const { normalize, emptyConnection, isHttps, EMULATOR_KEY: uiKey } = module.internals;
  assert.equal(uiKey, EMULATOR_KEY);
  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), { type: 'cosmosdb', name: 'x', endpoint: '', accountKey: '', database: '', trustServerCertificate: false });
  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'n', endpoint: ' acct.documents.azure.com ', accountKey: ' k== ', database: ' demo ', trustServerCertificate: true }))), {
    name: 'n', type: 'cosmosdb', endpoint: 'https://acct.documents.azure.com', accountKey: 'k==', database: 'demo', trustServerCertificate: true,
  });
  assert.equal(normalize({ endpoint: 'http://localhost:8081/', trustServerCertificate: true }).trustServerCertificate, false);
  assert.equal(isHttps(''), false);
  assert.equal(isHttps('http://x'), false);
});

test('saving puts the account key in the keystore as the password', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', accountKey: 'k==' });
  assert.deepEqual(Object.fromEntries(store), { 'db-password-local': 'k==' });
  await storeLogin(secure, { name: 'local', accountKey: '' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'local' });
});
