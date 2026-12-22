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

test("defines rosetta-studio.teiid with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.teiid');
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
  assert.equal(ui.accentColor, '#5B3E96');
  assert.equal(ui.listDetails({ host: 'h', port: 1234, database: 'sales', vdbVersion: '2', schema: 'crm' }), 'h:1234/sales.2/crm');
  assert.equal(ui.listDetails({ host: 'h', database: 'sales' }), 'h:35432/sales');
  assert.deepEqual([...ui.envFields], []);
});

const formOf = (module) => {
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  return Form;
};
const valuesOf = (tree) => {
  const values = {};
  walk(tree, (node) => node.props && node.props.label && (values[node.props.label] = node.props.value));
  return values;
};
const checkboxes = (tree) => {
  const out = [];
  walk(tree, (node) => node.props && node.props.control && out.push(node.props.control.props.checked));
  return out;
};

test('a new form shows the server fields, VDB and its version, SSL mode, the model picker, the option and the note', () => {
  const { module } = load();
  const fresh = formOf(module)({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'VDB', 'VDB version', 'User', 'Password', 'SSL mode', 'Model'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(labels(fresh).some((label) => /system schemas/.test(label)));
  assert.deepEqual(checkboxes(fresh), [false]);
  assert.ok(texts(fresh).includes('List models'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(
    texts(fresh).some((text) => /driver is inside the extension/.test(text) && /Teiid SQL/.test(text) && /no dbt profile/.test(text)),
  );
  const values = valuesOf(fresh);
  assert.equal(values.Port, 35432);
  assert.equal(values.VDB, '');
  assert.equal(values['VDB version'], '');
  assert.equal(values.User, '');
  assert.equal(values.Model, '');
  assert.equal(values['SSL mode'], 'disable');
});

test('an edited connection keeps its settings', () => {
  const { module } = load();
  const edited = formOf(module)({
    onCancel() {},
    connection: {
      id: '1',
      connection: { type: 'teiid', name: 'saved', host: 'x', database: 'sales', vdbVersion: '3', schema: 'crm', showSystem: true, sslmode: 'require' },
    },
  });
  assert.deepEqual(checkboxes(edited), [true]);
  const values = valuesOf(edited);
  assert.equal(values.Model, 'crm');
  assert.equal(values.VDB, 'sales');
  assert.equal(values['VDB version'], '3');
  assert.equal(values['SSL mode'], 'require');
  assert.equal(values['Connection Name'], 'saved');
});

test('a copied connection starts without a name', () => {
  const { module } = load();
  const copied = formOf(module)({
    onCancel() {},
    duplicateFrom: { connection: { type: 'teiid', name: 'saved', host: 'x', database: 'sales' } },
  });
  const values = valuesOf(copied);
  assert.equal(values['Connection Name'], '');
  assert.equal(values.VDB, 'sales');
});

test('saving puts the login in the keystore; normalize fills in defaults', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'studio', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'studio', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'teiid', name: 'x', host: 'localhost', port: 35432, database: '', vdbVersion: '', schema: '', username: '', password: '',
    sslmode: 'disable', showSystem: false,
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', database: ' sales ', vdbVersion: 2, schema: ' crm ', username: ' u ' }))),
    { name: 'n', type: 'teiid', host: 'h', port: 35432, database: 'sales', vdbVersion: '2', schema: 'crm', username: 'u', sslmode: 'disable', showSystem: false },
  );
  assert.equal(normalize({ showSystem: true }).showSystem, true);
});
