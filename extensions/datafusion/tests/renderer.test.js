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

// Objects made inside the vm come from another realm.
const plain = (value) => JSON.parse(JSON.stringify(value));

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

test("defines rosetta-studio.datafusion with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.datafusion');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and its own logo, no dbt env fields', () => {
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
  assert.equal(typeof ui.Form, 'function');
  assert.equal(ui.listDetails({ folder: '/home/me/data/shop/' }), 'shop');
  assert.equal(ui.listDetails({ folder: 'C:\\data\\shop', subfolders: 'schemas' }), 'shop (subfolders as schemas)');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'x'), '');
});

test('a new connection starts with commas, a header row and subfolders as tables; saving trims and fills defaults', () => {
  const { module } = load();
  const { emptyConnection, normalize } = module.internals;
  assert.deepEqual(plain(emptyConnection('local')), {
    type: 'datafusion',
    name: 'local',
    folder: '',
    subfolders: 'tables',
    tables: '',
    csvDelimiter: ',',
    csvHeader: true,
    initSql: '',
    pythonPath: '',
  });
  assert.deepEqual(
    plain(normalize({ name: 'x', folder: ' /data ', subfolders: 'odd', csvDelimiter: '', csvHeader: false, tables: ' a ', initSql: ' SET x = 1; ', pythonPath: ' /py ' })),
    { type: 'datafusion', name: 'x', folder: '/data', subfolders: 'tables', tables: 'a', csvDelimiter: ',', csvHeader: false, initSql: 'SET x = 1;', pythonPath: '/py' },
  );
  assert.equal(normalize({ subfolders: 'schemas' }).subfolders, 'schemas');
});

test('the form shows the folder, its layout, the header switch and Test Connection; advanced settings are folded', () => {
  const { module } = load();
  module.activate({ connections: { register: () => {} }, ipc: { invoke: async () => ({ ok: true }) } });
  const tree = module.internals.DataFusionForm({ onCancel: () => {} });
  const shown = labels(tree);
  ['Connection Name', 'Data folder', 'Subfolders', 'CSV files have a header row'].forEach((label) => assert.ok(shown.includes(label), label));
  ['Tables to load', 'CSV delimiter', 'Startup SQL', 'Python executable'].forEach((label) => assert.ok(!shown.includes(label), label));
  const words = texts(tree);
  ['Browse...', 'List tables', 'Advanced settings', 'Test Connection'].forEach((text) => assert.ok(words.includes(text), text));
  assert.ok(words.some((text) => /pip install datafusion/.test(text)));
  assert.ok(words.some((text) => /no dbt profile/.test(text)));
  module.deactivate();
});

test('editing keeps the saved settings; a copy starts without a name', () => {
  const { module } = load();
  const saved = { id: 'c1', connection: { type: 'datafusion', name: 'shop', folder: '/data/shop', subfolders: 'schemas' } };
  let tree = module.internals.DataFusionForm({ onCancel: () => {}, connection: saved });
  let folder = null;
  walk(tree, (n) => n.props && n.props.label === 'Data folder' && (folder = n.props.value));
  assert.equal(folder, '/data/shop');
  let name = null;
  tree = module.internals.DataFusionForm({ onCancel: () => {}, duplicateFrom: saved });
  walk(tree, (n) => n.props && n.props.label === 'Connection Name' && (name = n.props.value));
  assert.equal(name, '');
});
