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

test("defines rosetta-studio.questdb with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.questdb');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half and the neutral mark', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  const logo = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'));
  assert.equal(Buffer.from(ui.icon.split(',')[1], 'base64').equals(logo), true);
  assert.match(logo.toString(), />QDB</);
  assert.match(logo.toString(), /#A23154/);
  assert.equal(ui.accentColor, '#A23154');
  assert.equal(ui.listDetails({ host: 'h', port: 1234, database: 'x' }), 'h:1234/x');
  assert.equal(ui.listDetails({ host: 'h' }), 'h:8812/qdb');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'x' }, 'dbname'), 'x');
  assert.equal(ui.envFieldValue({}, 'dbname'), 'qdb');
  assert.equal(ui.envFieldValue({ schema: 'marts' }, 'schema'), 'public');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the server fields, TLS and the dbt port, and no schema picker', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } } });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Database', 'User', 'Password', 'SSL mode', 'dbt port'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Schema'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).some((text) => /dbt-questdb/.test(text)));
  const values = {};
  walk(fresh, (node) => node.props && node.props.label && (values[node.props.label] = node.props.value));
  assert.equal(values.Host, 'localhost');
  assert.equal(values.Port, 8812);
  assert.equal(values.User, 'admin');
  assert.equal(values['dbt port'], 9000);

  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'questdb', name: 'ent', host: 'x', sslmode: 'require' } },
  });
  const ssl = [];
  walk(edited, (node) => node.props && node.props.label === 'SSL mode' && ssl.push(node.props.value));
  assert.deepEqual(ssl, ['require']);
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
  await storeLogin(secure, { name: 'local', username: 'admin', password: 'quest', database: 'qdb' });
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-local': 'admin',
    'db-password-local': 'quest',
    'db-dbname-local': 'qdb',
    'db-schema-local': 'public',
  });
  await storeLogin(secure, { name: 'local', username: 'admin', password: '', database: '' });
  assert.equal(store.has('db-password-local'), false);
  assert.equal(store.get('db-dbname-local'), 'qdb');
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 8812);
  assert.equal(empty.username, 'admin');
  assert.equal(empty.database, 'qdb');
  assert.equal(empty.sslmode, 'disable');
  assert.equal(empty.dbtPort, 9000);
  assert.equal('schema' in empty, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' h ', port: '', database: '', username: ' u ', sslmode: '', dbtPort: '' }))),
    { name: 'n', type: 'questdb', host: 'h', port: 8812, database: 'qdb', username: 'u', sslmode: 'disable', dbtPort: 9000 },
  );
});
