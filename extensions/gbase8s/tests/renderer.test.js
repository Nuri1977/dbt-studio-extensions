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


test("defines rosetta-studio.gbase8s with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.gbase8s');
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, database: 'shop' }), 'h:1234/shop');
  assert.equal(ui.listDetails({ host: 'h', database: 'demo' }), 'h:9088/demo');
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

test('a new form shows the server fields, the database picker, the SQL mode, DELIMIDENT on, the driver jar field open and the note', () => {
  const { module } = load();
  const fresh = formOf(module)({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Server name', 'User', 'Password', 'Database', 'SQL mode', 'JDBC driver jar', 'Java executable', 'Query timeout (seconds)', 'Connection properties'].forEach(
    (label) => assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(labels(fresh).some((label) => /DELIMIDENT=y/.test(label)));
  assert.deepEqual(checkboxes(fresh), [true]);
  assert.ok(texts(fresh).includes('List databases'));
  assert.ok(texts(fresh).includes('Hide advanced settings'), 'advanced settings start open while the driver jar is empty');
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(
    texts(fresh).some((text) => /Java 11 or later/.test(text) && /com\.gbasedbt:jdbc/.test(text) && /grew out of IBM Informix/.test(text) && /SELECT FIRST n, TOP n or LIMIT n/.test(text) && /no dbt profile/.test(text)),
  );
  const values = valuesOf(fresh);
  assert.equal(values.Port, 9088);
  assert.equal(values.User, 'gbasedbt');
  assert.equal(values.Database, 'demo');
  assert.equal(values['SQL mode'], 'gbase');
  assert.ok(texts(fresh).includes('Oracle compatible') && texts(fresh).includes('MySQL compatible'));
});

test('an edited connection keeps its settings, and the advanced settings start hidden once the jar is set', () => {
  const { module } = load();
  const edited = formOf(module)({
    onCancel() {},
    connection: { id: '1', connection: { type: 'gbase8s', name: 'saved', host: 'x', database: 'stores', server: 'gbase01', sqlMode: 'oracle', delimident: false, driverJar: '/d/jdbc.jar' } },
  });
  assert.deepEqual(checkboxes(edited), [false]);
  const values = valuesOf(edited);
  assert.equal(values.Database, 'stores');
  assert.equal(values['Server name'], 'gbase01');
  assert.equal(values['SQL mode'], 'oracle');
  assert.ok(!labels(edited).includes('JDBC driver jar'), 'advanced settings start hidden');
  assert.ok(texts(edited).includes('Advanced settings'));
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
  await storeLogin(secure, { name: 'local', username: 'gbasedbt', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'gbasedbt', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: '', password: '' });
  assert.equal(store.size, 0);
  await storeLogin(null, { name: 'local' });

  assert.deepEqual(JSON.parse(JSON.stringify(emptyConnection('x'))), {
    type: 'gbase8s', name: 'x', host: 'localhost', port: 9088, database: 'demo', server: '', username: 'gbasedbt', password: '',
    sqlMode: 'gbase', delimident: true, driverJar: '', javaPath: '', queryTimeout: '', properties: '',
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', database: ' d ', server: ' s ', username: ' u ', driverJar: ' /d/jdbc.jar ', javaPath: ' /jdk ', queryTimeout: '30', properties: ' A=1 ' }))),
    { name: 'n', type: 'gbase8s', host: 'h', port: 9088, database: 'd', server: 's', username: 'u', sqlMode: 'gbase', delimident: true, driverJar: '/d/jdbc.jar', javaPath: '/jdk', queryTimeout: 30, properties: 'A=1' },
  );
  assert.equal(normalize({ queryTimeout: '0' }).queryTimeout, '');
  assert.equal(normalize({ delimident: false }).delimident, false);
  assert.equal(normalize({ sqlMode: 'mysql' }).sqlMode, 'mysql');
  assert.equal(normalize({ sqlMode: 'db2' }).sqlMode, 'gbase');
  assert.deepEqual([...ADVANCED_FIELDS.map((field) => field.label)], ['JDBC driver jar', 'Java executable', 'Query timeout (seconds)', 'Connection properties']);
});
