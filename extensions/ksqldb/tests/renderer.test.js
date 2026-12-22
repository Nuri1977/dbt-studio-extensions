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

test("defines rosetta-studio.ksqldb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.ksqldb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and a neutral icon', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  const { descriptor, ui } = registered[0];
  assert.deepEqual(JSON.parse(JSON.stringify(descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: 'h', port: 28088 }), 'http://h:28088');
  assert.equal(ui.listDetails({ host: 'h', ssl: true }), 'https://h:8088');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the port, optional sign-in, push query limits, Check server and Test', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User (optional)', 'Password (optional)', 'Push queries start from', 'Push query rows', 'Push query seconds'].forEach(
    (label) => assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(labels(fresh).some((label) => /^Use HTTPS/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('Check server'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no dbt adapter/.test(text)));

  const secured = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'ksqldb', name: 'prod', host: 'x', ssl: true } },
  });
  assert.ok(labels(secured).some((label) => /Trust the server/.test(label)));
});

test('saving trims the settings and puts the user and password in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'cloud', username: 'KEY', password: 'SECRET' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-cloud': 'KEY', 'db-password-cloud': 'SECRET' });
  await storeLogin(secure, { name: 'cloud', username: '', password: '' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'cloud' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 8088);
  assert.equal(empty.offsetReset, 'earliest');
  assert.equal(empty.pushRowLimit, 100);
  assert.equal(empty.pushSeconds, 10);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', host: ' http://h/ ', port: '', username: ' u ', password: 'pw ', offsetReset: 'odd', pushRowLimit: '25.7', pushSeconds: '-1', ssl: false, trustServerCertificate: true }),
      ),
    ),
    { name: 'm', type: 'ksqldb', host: 'h', port: 8088, ssl: false, trustServerCertificate: false, username: 'u', password: 'pw ', offsetReset: 'earliest', pushRowLimit: 25, pushSeconds: 10 },
  );
  const secured = normalize({ host: 'h', port: '28088', offsetReset: 'latest', ssl: true, trustServerCertificate: true });
  assert.equal(secured.port, 28088);
  assert.equal(secured.offsetReset, 'latest');
  assert.equal(secured.trustServerCertificate, true);
});
