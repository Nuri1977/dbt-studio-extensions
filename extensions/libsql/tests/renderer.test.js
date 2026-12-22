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

test("defines rosetta-studio.libsql with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.libsql');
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
  assert.equal(ui.listDetails({ url: 'libsql://db-acme.turso.io?authToken=x' }), 'libsql://db-acme.turso.io');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'x'), '');
});

test('the form shows the URL and the table list; the auth token is under the advanced settings, open for Turso', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Database URL'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Auth token'));
  assert.ok(texts(fresh).includes('List tables'));
  assert.ok(texts(fresh).includes('Advanced settings'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter for a libSQL server/.test(text)));

  const turso = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'libsql', name: 'cloud', url: 'libsql://db-acme.turso.io', token: 't' } } });
  assert.ok(labels(turso).includes('Auth token'));
  assert.ok(labels(turso).some((label) => /Show system tables/.test(label)));
});

test('saving moves a token pasted in the URL to its field and keeps it in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, isTurso } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
  };
  await storeLogin(secure, { name: 'c', token: 'jwt' });
  assert.deepEqual(Object.fromEntries(store), { 'db-token-c': 'jwt' });
  await storeLogin(secure, { name: 'c', token: '' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'c' });

  const empty = emptyConnection('x');
  assert.equal(empty.url, 'http://localhost:8080');
  assert.equal(empty.token, '');
  const pasted = normalize({ name: 'n', url: ' libsql://db-acme.turso.io/?authToken=abc%3D ', token: '' });
  assert.equal(pasted.url, 'libsql://db-acme.turso.io');
  assert.equal(pasted.token, 'abc=');
  assert.equal(normalize({ url: 'http://localhost:8080/', token: 'Bearer t1' }).token, 't1');
  assert.equal(normalize({ url: 'x?authToken=old', token: 'kept' }).token, 'kept');
  assert.equal(isTurso('https://db-acme.aws-eu-west-1.turso.io'), true);
  assert.equal(isTurso('http://localhost:8080'), false);
});
