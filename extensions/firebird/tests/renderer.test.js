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

test("defines rosetta-studio.firebird with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.firebird');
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
  assert.equal(ui.listDetails({ host: 'h', port: 3051, database: '/data/sales.fdb' }), 'h:3051/sales');
  assert.equal(ui.listDetails({ host: 'h', database: 'employee' }), 'h:3050/employee');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ database: 'C:\\data\\ERP.fdb' }, 'dbname'), 'ERP');
  assert.equal(ui.envFieldValue({ database: '/data/sales.fdb' }, 'schema'), '');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the server fields and the character set, with no schema picker', () => {
  const { module } = load();
  let Form;
  module.activate({ connections: { register: (item) => { Form = item.ui.Form; } } });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Host', 'Port', 'Database', 'User', 'Password', 'Role', 'Character set'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).includes('Schema'));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).includes('UTF8'));
  // A saved character set the list does not have is still shown.
  const odd = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'firebird', name: 'old', host: 'h', database: 'd', charset: 'BIG_5' } } });
  assert.ok(texts(odd).includes('BIG_5'));
});

test('the character sets match the main half', () => {
  const { module } = load();
  const { CHARSETS } = require('../main.js').internals;
  assert.deepEqual([...module.internals.CHARSETS], CHARSETS);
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
  store.set('db-schema-erp', 'OLD');
  const saved = { name: 'erp', username: 'SYSDBA', password: 'pw', database: '/var/lib/firebird/data/erp.fdb' };
  await storeLogin(secure, saved);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-erp': 'SYSDBA',
    'db-password-erp': 'pw',
    'db-dbname-erp': 'erp',
  });
  await storeLogin(secure, { ...saved, password: '' });
  assert.equal(store.has('db-password-erp'), false);
  await storeLogin(null, { name: 'erp' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.port, 3050);
  assert.equal(empty.username, 'SYSDBA');
  assert.equal(empty.charset, 'UTF8');
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalize({ name: 'm', host: ' h ', port: '', username: ' SYSDBA ', database: ' /d/x.fdb ', role: ' R ', charset: ' win1252 ' }),
      ),
    ),
    { name: 'm', type: 'firebird', host: 'h', port: 3050, username: 'SYSDBA', database: '/d/x.fdb', role: 'R', charset: 'WIN1252' },
  );
  assert.equal(normalize({ charset: '' }).charset, 'UTF8');
});
