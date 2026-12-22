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

test("defines rosetta-studio.datastore with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.datastore');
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
  assert.equal(ui.listDetails({ projectId: 'my-proj' }), 'my-proj');
  assert.equal(ui.listDetails({ projectId: 'my-proj', databaseId: 'db-1', namespace: 'sales' }), 'my-proj/db-1 · sales');
  assert.equal(
    ui.listDetails({ projectId: 'studio-demo', namespace: 'studio_demo', authType: 'emulator', emulatorHost: 'localhost:18081' }),
    'studio-demo · studio_demo · emulator localhost:18081',
  );
  assert.deepEqual([...ui.envFields], []);
});

test('the form shows the project, database, sign-in, namespace picker and Test Connection; the sign-in picks its field', () => {
  const { module } = load();
  const Form = formOf(module);
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Project ID', 'Database ID (optional)', 'Sign in with', 'Namespace (optional)'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Service-account key file'));
  assert.ok(!labels(fresh).includes('Emulator host'));
  assert.ok(texts(fresh).some((text) => /application-default login/.test(text)));
  assert.ok(texts(fresh).includes('List namespaces'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /no maintained dbt adapter/.test(text)));
  const keyed = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'datastore', name: 'k', projectId: 'p', authType: 'keyFile', keyFile: '/k.json' } } });
  assert.ok(labels(keyed).includes('Service-account key file'));
  assert.ok(!labels(keyed).includes('Emulator host'));
  const emulator = Form({ onCancel() {}, connection: { id: '2', connection: { type: 'datastore', name: 'e', projectId: 'p', authType: 'emulator', emulatorHost: 'localhost:8081' } } });
  assert.ok(labels(emulator).includes('Emulator host'));
  assert.ok(!texts(emulator).some((text) => /application-default login/.test(text)));
});

test('normalize trims, keeps only the chosen sign-in field and reads (default) and [default] as empty', () => {
  const { module } = load();
  const { normalize, emptyConnection } = module.internals;
  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'datastore', name: 'x', projectId: '', databaseId: '', namespace: '', authType: 'adc', keyFile: '', emulatorHost: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', projectId: ' p-1 ', databaseId: '(default)', namespace: ' [default] ', authType: 'keyFile', keyFile: ' /k.json ', emulatorHost: 'x:1' }))),
    { name: 'n', type: 'datastore', projectId: 'p-1', databaseId: '', namespace: '', authType: 'keyFile', keyFile: '/k.json', emulatorHost: '' },
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ projectId: 'p', authType: 'emulator', emulatorHost: ' http://localhost:18081/ ', keyFile: '/k.json' }))),
    { type: 'datastore', projectId: 'p', databaseId: '', namespace: '', authType: 'emulator', keyFile: '', emulatorHost: 'localhost:18081' },
  );
  assert.equal(normalize({ projectId: 'p', authType: 'emulator' }).emulatorHost, 'localhost:8081');
  assert.equal(normalize({ projectId: 'p', authType: 'other' }).authType, 'adc');
});
