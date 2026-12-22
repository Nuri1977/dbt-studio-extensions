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
  if (node.props && typeof node.props.renderInput === 'function') walk(node.props.renderInput({}), visit);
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

test('defines rosetta-studio.orientdb with Studio\'s shared libraries', () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.orientdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, without dbt, and its own icon', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(item.descriptor.capabilities.dbt, false);
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(ui.icon.split(',')[1], 'base64').toString('utf8'), fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8'));
  assert.equal(ui.listDetails({ host: 'h', port: 22480, database: '' }), 'h:22480');
  assert.equal(ui.listDetails({ host: 'h', database: 'demo', ssl: true }), 'https://h:2480/demo');
  assert.deepEqual([...ui.envFields], []);
});

test('the form: host, port, TLS, user, password, the database picker, system classes, Server info and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: 'orientdb' });
  ['Connection Name', 'Host', 'Port', 'Use TLS (https)', 'User', 'Password', 'Database'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(labels(fresh).some((label) => /Show system classes/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  ['List databases', 'Test Connection', 'Server info'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));
  const tls = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'orientdb', name: 'x', host: 'h', ssl: true } } });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
});

test('normalize: a pasted URL fills host, port, TLS and the database; the user defaults to root', () => {
  const { module } = load();
  const { normalize, fromUrl } = module.internals;
  assert.deepEqual({ ...fromUrl('https://graph.example:2443/connect/demo') }, { host: 'graph.example', port: 2443, ssl: true, database: 'demo' });
  assert.deepEqual({ ...fromUrl('http://localhost:2480/studio/index.html#/database/sales/browse') }, { host: 'localhost', port: 2480, ssl: false, database: 'sales' });
  assert.deepEqual({ ...fromUrl('http://user:pw@[::1]') }, { host: '::1', port: 2480, ssl: false });
  assert.equal(fromUrl('db.example'), null);
  const saved = normalize({ name: 'x', host: 'http://db.example:2481/connect/demo', port: '', username: ' ', password: 'p', trustServerCertificate: true, showSystemClasses: 1 });
  assert.deepEqual([saved.host, saved.port, saved.ssl, saved.database, saved.username, saved.password, saved.trustServerCertificate, saved.showSystemClasses], ['db.example', 2481, false, 'demo', 'root', 'p', false, true]);
  const plain = normalize({ name: 'x', host: ' h ', port: '2480', database: ' demo ', username: 'admin', password: null });
  assert.deepEqual([plain.host, plain.port, plain.database, plain.username, plain.password, plain.ssl], ['h', 2480, 'demo', 'admin', '', false]);
});

test('saving puts the login in the Studio keystore; a new connection signs in as root on port 2480', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, infoText } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'root', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'root', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root' });
  await storeLogin(null, { name: 'local' });
  const empty = emptyConnection('x');
  assert.deepEqual([empty.type, empty.host, empty.port, empty.username, empty.database, empty.ssl, empty.showSystemClasses], ['orientdb', 'localhost', 2480, 'root', '', false, false]);
  assert.equal(infoText({ summary: 'OrientDB 3.2.58 · database demo' }), 'OrientDB 3.2.58 · database demo');
  assert.equal(infoText(null), 'OrientDB');
});
