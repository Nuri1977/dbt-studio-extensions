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

const register = (module, ipc) => {
  let item;
  module.activate({ connections: { register: (it) => { item = it; } }, ipc });
  return item;
};

test("defines rosetta-studio.dynamodb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.dynamodb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, a neutral icon and no dbt', () => {
  const { module } = load();
  const { descriptor, ui } = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(descriptor.capabilities.dbt, false);
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.ok(Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))));
  assert.equal(ui.listDetails({ region: 'eu-west-2' }), 'AWS eu-west-2');
  assert.equal(ui.listDetails({ region: 'us-east-1', endpoint: 'http://localhost:8000' }), 'http://localhost:8000 (us-east-1)');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: region, endpoint, keys, session token, the list button and the PartiQL note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'ddb' });
  ['Connection Name', 'Region', 'Endpoint', 'Access key ID', 'Secret access key', 'Session token'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(texts(fresh).includes('List tables'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /PartiQL/.test(text) && /no dbt profile/.test(text)));
  // Advanced settings are folded away at first.
  assert.ok(!labels(fresh).includes('Tables shown in the Data tree'));
});

test('saving keeps trimmed values and a numeric sample size', () => {
  const { module } = load();
  const { normalize, emptyConnection } = module.internals;
  const saved = normalize({
    ...emptyConnection('x'),
    region: ' eu-west-1 ',
    endpoint: 'http://localhost:8000/',
    accessKeyId: ' AKIA ',
    secretAccessKey: 's ',
    sampleSize: '5',
  });
  assert.equal(saved.type, 'dynamodb');
  assert.equal(saved.region, 'eu-west-1');
  assert.equal(saved.endpoint, 'http://localhost:8000');
  assert.equal(saved.accessKeyId, 'AKIA');
  assert.equal(saved.secretAccessKey, 's ');
  assert.equal(saved.sampleSize, 5);
  assert.equal(normalize({ ...emptyConnection('x'), sampleSize: '' }).sampleSize, 20);
});

test('the keys go to the Studio keystore; an empty session token removes an old one', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'aws', accessKeyId: 'AKIA', secretAccessKey: 'secret', sessionToken: 'tok' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-aws': 'AKIA', 'db-password-aws': 'secret', 'db-token-aws': 'tok' });
  await storeLogin(secure, { name: 'aws', accessKeyId: 'AKIA', secretAccessKey: 'secret', sessionToken: '' });
  assert.equal(store.has('db-token-aws'), false);
  await storeLogin(null, { name: 'aws' });
});

test('the List tables button asks the main half on its channel', async () => {
  const { module } = load();
  const asked = [];
  const { Form } = register(module, {
    invoke: async (channel, conn) => {
      asked.push([channel, conn.type, conn.region]);
      return { ok: true, items: ['flights'] };
    },
  }).ui;
  const form = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'dynamodb', name: 'x', region: 'us-east-1', accessKeyId: 'a', secretAccessKey: 'b' } } });
  let button = null;
  walk(form, (n) => {
    if (n.props && n.props.onClick && (n.children || []).flat().includes('List tables')) button = n;
  });
  assert.ok(button, 'no List tables button');
  assert.equal(button.props.disabled, false);
  await button.props.onClick();
  assert.deepEqual(asked, [['dynamodb:list-tables', 'dynamodb', 'us-east-1']]);
});
