// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor, PICK_CHANNEL } = require('../main.js').internals;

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
const ticks = (tree) => {
  const out = {};
  walk(tree, (node) => node.props && node.props.control && (out[node.props.label] = node.props.control.props.checked));
  return out;
};

test("defines rosetta-studio.msaccess with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.msaccess');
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
  assert.equal(ui.listDetails({ file: '/data/sales.accdb' }), 'sales.accdb');
  assert.equal(ui.listDetails({ file: 'C:\\Data\\Northwind.mdb', readOnly: true }), 'Northwind.mdb (read-only)');
  assert.equal(ui.listDetails({}), '');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'dbname'), '');
  assert.equal(module.internals.PICK_CHANNEL, PICK_CHANNEL);
});

test('the form shows the file with Browse, the password, the two ticks and the note', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, path: '/picked.accdb' }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'File', 'Password'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Java executable'), 'advanced settings start hidden');
  assert.ok(!labels(fresh).includes('Host'), 'a file has no host');
  assert.ok(texts(fresh).includes('Browse...'));
  assert.ok(texts(fresh).includes('Advanced settings'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /Java 11 or later/.test(text) && /UCanAccess/.test(text) && /no dbt profile/.test(text)));
  assert.deepEqual(Object.values(ticks(fresh)), [false, false]);
  assert.ok(Object.keys(ticks(fresh)).some((label) => /^Open read-only/.test(label)));
  assert.ok(Object.keys(ticks(fresh)).some((label) => /^Create the file if it does not exist/.test(label)));
  const values = {};
  walk(fresh, (node) => node.props && node.props.label && (values[node.props.label] = node.props.value));
  assert.equal(values.File, '');
  let password = null;
  walk(fresh, (node) => node.props && node.props.label === 'Password' && (password = node.props.type));
  assert.equal(password, 'password');

  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'msaccess', name: 'saved', file: '/data/shop.mdb', readOnly: true } },
  });
  const seen = {};
  walk(edited, (node) => node.props && node.props.label && (seen[node.props.label] = node.props.value));
  assert.equal(seen.File, '/data/shop.mdb');
  assert.equal(seen['Connection Name'], 'saved');
  assert.deepEqual(Object.values(ticks(edited)), [true, false]);
});

test('saving puts the password in the keystore; normalize fills in defaults', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize, ADVANCED_FIELDS } = module.internals;
  const store = new Map();
  const secure = {
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'msaccess', name: 'x', file: '', password: '', readOnly: false, create: false, diskMirror: false, javaPath: '', heapMb: '', queryTimeout: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', file: ' /d/s.accdb ', password: ' p ', readOnly: 'yes', create: true, diskMirror: true, javaPath: ' /jdk ', heapMb: '2048', queryTimeout: '30' }))),
    { name: 'n', type: 'msaccess', file: '/d/s.accdb', password: ' p ', readOnly: false, create: true, diskMirror: true, javaPath: '/jdk', heapMb: 2048, queryTimeout: 30 },
  );
  assert.equal(normalize({ queryTimeout: '0' }).queryTimeout, '');
  assert.equal(normalize({ heapMb: 'x' }).heapMb, '');
  assert.equal(normalize({}).password, '');
  assert.deepEqual([...ADVANCED_FIELDS.map((field) => field.label)], ['Java executable', 'Java memory (MB)', 'Query timeout (seconds)']);
});
