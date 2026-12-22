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


test("defines rosetta-studio.yashandb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.yashandb');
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, schema: 'DEMO' }), 'h:1234/DEMO');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:1688');
  assert.deepEqual([...ui.envFields], []);
  assert.equal(ui.envFieldValue({}, 'dbname'), '');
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

test('a new form shows the server fields, the schema picker, hidden advanced settings and the note', () => {
  const { module } = load();
  const fresh = formOf(module)({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'User', 'Password', 'Schema'].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('JDBC driver jar'), 'advanced settings start hidden: the driver is bundled');
  assert.ok(texts(fresh).includes('Advanced settings'));
  assert.ok(labels(fresh).includes('Show only this schema in the Data tree'));
  assert.deepEqual(checkboxes(fresh), [false]);
  assert.ok(texts(fresh).includes('List schemas'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(
    texts(fresh).some((text) => /Java 11 or later/.test(text) && /bundled YashanDB JDBC driver/.test(text) && /Oracle-style SQL/.test(text) && /no dbt profile/.test(text)),
  );
  const values = valuesOf(fresh);
  assert.equal(values.Port, 1688);
  assert.equal(values.User, 'SYS');
  assert.equal(values.Schema, '');
});

test('an edited connection keeps its settings', () => {
  const { module } = load();
  const edited = formOf(module)({
    onCancel() {},
    connection: { id: '1', connection: { type: 'yashandb', name: 'saved', host: 'x', schema: 'DEMO', onlySchema: true, driverJar: '/d/yashandb-jdbc-1.11.0.jar' } },
  });
  assert.deepEqual(checkboxes(edited), [true]);
  const values = valuesOf(edited);
  assert.equal(values.Schema, 'DEMO');
  assert.equal(values.Host, 'x');
  const { ADVANCED_FIELDS } = module.internals;
  assert.equal(ADVANCED_FIELDS.find((field) => field.name === 'driverJar').required, undefined, 'the driver jar is optional');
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
    type: 'yashandb', name: 'x', host: 'localhost', port: 1688, username: 'SYS', password: '', schema: '', onlySchema: false,
    driverJar: '', javaPath: '', queryTimeout: '', properties: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', schema: ' DEMO ', onlySchema: true, username: ' u ', driverJar: ' /d/yas.jar ', javaPath: ' /jdk ', queryTimeout: '30', properties: ' A=1 ' }))),
    { name: 'n', type: 'yashandb', host: 'h', port: 1688, username: 'u', schema: 'DEMO', onlySchema: true, driverJar: '/d/yas.jar', javaPath: '/jdk', queryTimeout: 30, properties: 'A=1' },
  );
  assert.equal(normalize({ queryTimeout: '0' }).queryTimeout, '');
  assert.equal(normalize({ schema: '', onlySchema: true }).onlySchema, false, 'no schema, no filter');
  assert.deepEqual([...ADVANCED_FIELDS.map((field) => field.label)], ['JDBC driver jar', 'Java executable', 'Query timeout (seconds)', 'Connection properties']);
});
