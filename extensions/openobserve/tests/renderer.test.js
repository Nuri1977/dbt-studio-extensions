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

test("defines rosetta-studio.openobserve with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.openobserve');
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
  assert.equal(ui.listDetails({ host: 'h', port: 25080, organization: 'acme' }), 'http://h:25080 · acme');
  assert.equal(ui.listDetails({ host: 'h', https: true, basePath: '/o2' }), 'https://h:5080/o2 · default');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({ host: 'h' }, 'dbname'), '');
});

test('the form shows the server fields, the organization, the sign-in, the time window and the timeout', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: {
      register: (item) => {
        Form = item.ui.Form;
      },
    },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  [
    'Connection Name',
    'Host',
    'Port',
    'Base path (optional)',
    'Use HTTPS',
    'Organization',
    'E-mail',
    'Password',
    'Time window',
    'Query timeout in seconds (optional)',
    'Show _timestamp as date and time (UTC)',
  ].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes('List organizations'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /time window/.test(text) && /no dbt adapter/.test(text)));
  // The time window offers every window of main.js, in order.
  assert.ok(texts(fresh).includes('Last 24 hours'));
  assert.ok(texts(fresh).includes('All time'));

  const open = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'openobserve', name: 'dev', host: 'x', https: true } } });
  assert.ok(labels(open).some((label) => /Trust the server/.test(label)));
});

test('the windows are those of main.js', () => {
  const { module } = load();
  const { TIME_WINDOWS: mainWindows } = require('../main.js').internals;
  assert.deepEqual([...module.internals.TIME_WINDOWS.map((w) => w.value)], Object.keys(mainWindows));
});

test('saving puts the login in the keystore and normalizes the form', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'root@example.com', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root@example.com', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.deepEqual(Object.fromEntries(store), {});
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 5080);
  assert.equal(empty.organization, 'default');
  assert.equal(empty.timeWindow, '24h');
  assert.equal(empty.https, false);
  assert.equal(empty.timestampAsDate, true);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', host: ' http://o2.local/ ', port: '', organization: ' ', username: ' a@b.c ', password: 'pw', https: false, trustServerCertificate: true, timeWindow: '2d', queryTimeout: 'x' }),
      ),
    ),
    {
      name: 'm',
      type: 'openobserve',
      host: 'o2.local',
      port: 5080,
      basePath: '',
      https: false,
      trustServerCertificate: false,
      organization: 'default',
      username: 'a@b.c',
      password: 'pw',
      timeWindow: '24h',
      queryTimeout: '',
      timestampAsDate: true,
    },
  );
  const tls = normalize({ host: 'h', port: '25080', https: true, trustServerCertificate: true, timeWindow: '7d', queryTimeout: '30', timestampAsDate: false });
  assert.equal(tls.port, 25080);
  assert.equal(tls.trustServerCertificate, true);
  assert.equal(tls.timeWindow, '7d');
  assert.equal(tls.queryTimeout, 30);
  assert.equal(tls.timestampAsDate, false);
});
