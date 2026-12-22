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

test("defines rosetta-studio.polardbx with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.polardbx');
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

test('the form shows the server fields, the database picker, TLS and Check server', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ["Connection Name", "Host", "Port", "User", "Password", "Database", "Use TLS"].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  assert.ok(texts(fresh).includes("List databases"));
  assert.ok(texts(fresh).includes('Test Connection'));
  assert.ok(texts(fresh).includes('Check server'));
  assert.ok(texts(fresh).some((t) => /dbt-mysql/.test(t) && /polardbx_dbt_fixes\.sql/.test(t)));


  const tls = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'polardbx', name: 'cloud', host: 'x', database: 'd', ssl: true } },
  });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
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
  assert.equal(empty.username, "polardbx_root");
  assert.equal(empty.ssl, false);
  assert.deepEqual(JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' root ', database: ' demo ', ssl: false, trustServerCertificate: true }))), { name: 'm', type: 'polardbx', host: 'h', port: 3306, username: 'root', database: 'demo', ssl: false, trustServerCertificate: false });
});

test('database modes read as words in the picker help', () => {
  const { module } = load();
  const { modeLabel } = module.internals;
  assert.match(modeLabel('auto'), /AUTO mode: PARTITION BY, BROADCAST and SINGLE/);
  assert.match(modeLabel('drds'), /DRDS mode: DBPARTITION BY/);
  assert.equal(modeLabel('other'), 'other mode');
});
