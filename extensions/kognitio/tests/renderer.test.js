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


test("defines rosetta-studio.kognitio with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.kognitio');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, no dbt env fields', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, schema: 'SHOP' }), 'h:1234/SHOP');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:6550');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'dbname'), '');
});

test('the form shows the server fields, encryption, the schema picker, the driver jar (open while unset) and the note', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  [
    'Connection Name', 'Host', 'Port', 'User', 'Password', 'Schema', 'Encryption', 'JDBC driver jar',
    'Trust store or server certificate', 'Trust store password', 'Java executable', 'Query timeout (seconds)',
  ].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Database'));
  assert.ok(texts(fresh).includes('List schemas'));
  assert.ok(texts(fresh).includes('Hide advanced settings'), 'advanced settings start open without a driver jar');
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /Java 11 or later/.test(text) && /not bundled/.test(text) && /LIMIT n/.test(text) && /no dbt profile/.test(text)));
  const values = {};
  walk(fresh, (node) => node.props && node.props.label && (values[node.props.label] = node.props.value));
  assert.equal(values.Port, 6550);
  assert.equal(values.User, 'SYS');
  assert.equal(values.Encryption, 'on');
  assert.equal(values['JDBC driver jar'], '');
  assert.ok(texts(fresh).some((text) => /^On: encrypted/.test(text)));
  assert.ok(texts(fresh).some((text) => /^Off: a plain session/.test(text)));
  const help = {};
  walk(fresh, (node) => node.props && node.props.label && (help[node.props.label] = node.props.helperText));
  assert.match(help['JDBC driver jar'], /KognitioJDBC\.jar/);
  assert.match(help['Trust store or server certificate'], /servercert-<system id>\.pem/);

  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'kognitio', name: 'saved', host: 'x', schema: 'DEMO', encryption: 'off', driverJar: '/dl/KognitioJDBC.jar' } },
  });
  const seen = {};
  walk(edited, (node) => node.props && node.props.label && (seen[node.props.label] = node.props.value));
  assert.equal(seen.Schema, 'DEMO');
  assert.equal(seen.Encryption, 'off');
  assert.ok(texts(edited).includes('Advanced settings'), 'advanced settings start closed with a driver jar');
  assert.ok(!labels(edited).includes('JDBC driver jar'));
});

test('with encryption off, the trust store fields are not shown', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } } });
  const plain = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'kognitio', name: 'plain', host: 'x', encryption: 'off' } } });
  assert.ok(labels(plain).includes('JDBC driver jar'));
  assert.ok(!labels(plain).includes('Trust store or server certificate'));
  assert.ok(!labels(plain).includes('Trust store password'));
});

test('saving puts the login in the keystore; normalize fills in defaults', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, ADVANCED_FIELDS } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'SYS', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'SYS', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'kognitio', name: 'x', host: 'localhost', port: 6550, schema: '', username: 'SYS', password: '',
    encryption: 'on', trustStore: '', trustStorePassword: '', driverJar: '', javaPath: '', queryTimeout: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', schema: ' s ', username: ' u ', encryption: 'x', trustStore: ' /c.pem ', driverJar: ' /dl/k.jar ', javaPath: ' /jdk ', queryTimeout: '30' }))),
    { name: 'n', type: 'kognitio', host: 'h', port: 6550, schema: 's', username: 'u', encryption: 'on', trustStore: '/c.pem', trustStorePassword: '', driverJar: '/dl/k.jar', javaPath: '/jdk', queryTimeout: 30 },
  );
  assert.equal(normalize({ encryption: 'off' }).encryption, 'off');
  assert.equal(normalize({ queryTimeout: '0' }).queryTimeout, '');
  assert.deepEqual([...ADVANCED_FIELDS.map((field) => field.label)], [
    'JDBC driver jar', 'Trust store or server certificate', 'Trust store password', 'Java executable', 'Query timeout (seconds)',
  ]);
});
