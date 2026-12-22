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

test("defines rosetta-studio.percona with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.percona');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 3307, database: 'demo' }), "h:3307/demo");
  assert.equal(ui.listDetails({ host: 'h' }), "h:3306/");
  assert.deepEqual([...ui.envFields], ["dbname", "schema"]);
  assert.equal(ui.envFieldValue({ database: 'sales' }, "dbname"), "sales");
  assert.equal(ui.envFieldValue({ database: 'sales' }, "schema"), "sales");
  assert.equal(ui.envFieldValue({}, "schema"), "");
});

test('the form shows the server fields, the database picker, TLS, key retrieval and Check server', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ["Connection Name", "Host", "Port", "User", "Password", "Database"].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(labels(fresh).some((label) => /^Use TLS/.test(label)));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(labels(fresh).some((label) => /Allow public key retrieval/.test(label)));
  assert.ok(texts(fresh).includes("List databases"));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).includes('Check server'));


  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'percona', name: 'cloud', host: 'x', database: 'd', ssl: true } },
  });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
  // With TLS the key is not needed, so the box is not offered.
  assert.ok(!labels(tls).some((label) => /Allow public key retrieval/.test(label)));
});

test('saving puts the login and the env fields where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'root', password: 'pw', database: 'demo' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'pw', 'db-dbname-local': 'demo', 'db-schema-local': 'demo' });
  await storeLogin(secure, { ...{ name: 'local', username: 'root', password: 'pw', database: 'demo' }, password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 3306);
  assert.equal(empty.username, "root");
  assert.equal(empty.ssl, false);
  assert.equal(empty.allowPublicKeyRetrieval, false);
  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' root ', database: ' demo ', ssl: false, trustServerCertificate: true, allowPublicKeyRetrieval: true }))), { name: 'm', type: 'percona', host: 'h', port: 3306, username: 'root', database: 'demo', ssl: false, trustServerCertificate: false, allowPublicKeyRetrieval: true });
  assert.equal(normalize({ ssl: true, allowPublicKeyRetrieval: true }).allowPublicKeyRetrieval, false);
});

test('the Check server answer reads as one line per Percona feature', () => {
  const { module } = load();
  const { describeInfo } = module.internals;
  const lines = describeInfo({
    version: '8.0.46-37',
    comment: 'Percona Server (GPL), Release 37, Revision 39e2b60e',
    percona: true,
    threadPool: { on: true, handling: 'pool-of-threads', size: 4 },
    userstat: true,
    audit: { plugin: 'audit_log', policy: 'ALL', handler: 'FILE' },
    masking: 'component_masking_functions',
    maskingFunctions: 20,
    keyring: [],
    myrocks: true,
    performanceSchema: true,
    compressionDictionaries: 1,
  });
  assert.deepEqual([...lines], [
    'Percona Server (GPL), Release 37, Revision 39e2b60e (8.0.46-37)',
    'Thread pool: on (4 groups)',
    'User statistics (userstat): on',
    'Audit log: on (audit_log, policy ALL, to FILE)',
    'Data masking: on (component_masking_functions, 20 functions)',
    'Keyring: none loaded',
    'MyRocks engine: available',
    'Performance Schema: on',
    'Compression dictionaries: 1',
  ]);
  const plain = describeInfo({
    version: '8.0.40',
    comment: 'MySQL Community Server - GPL',
    percona: false,
    threadPool: null,
    userstat: null,
    audit: { plugin: null },
    masking: false,
    maskingFunctions: 0,
    keyring: null,
    myrocks: false,
    performanceSchema: false,
    compressionDictionaries: null,
  });
  assert.match(plain[0], /not Percona Server/);
  assert.ok(plain.includes('Thread pool: could not read'));
  assert.ok(plain.includes('User statistics (userstat): could not read'));
  assert.ok(plain.includes('Audit log: off'));
  assert.ok(plain.includes('Data masking: off'));
  assert.ok(plain.includes('Keyring: could not read'));
  assert.ok(plain.includes('MyRocks engine: not installed'));
  assert.ok(!plain.some((line) => /Compression dictionaries/.test(line)));
});
