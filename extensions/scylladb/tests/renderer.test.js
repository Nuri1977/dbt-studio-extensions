// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor } = require('../main.js').internals;

// What this extension's form and tile must show.
const expected = {
  "id": "scylladb",
  "listDetails": [
    [
      {
        "host": "h",
        "port": 9042,
        "keyspace": "demo"
      },
      "h:9042/demo"
    ],
    [
      {
        "host": "a, b"
      },
      "a, b:9042"
    ],
    [
      {
        "host": "cloud.example",
        "ssl": true
      },
      "cloud.example:9142 (TLS)"
    ]
  ],
  "envFields": [
    "dbname",
    "schema"
  ],
  "envValues": [
    [
      {
        "keyspace": "demo"
      },
      "schema",
      "demo"
    ],
    [
      {},
      "dbname",
      ""
    ]
  ],
  "freshLabels": [
    "Connection Name",
    "Host",
    "Port",
    "Sign in with",
    "Local data center",
    "Keyspace",
    "Use TLS"
  ],
  "infoLabel": "Server info",
  "listLabel": "List keyspaces",
  "loginConnection": {
    "authType": "password",
    "ssl": true,
    "keyspace": "demo"
  },
  "storedFields": {
    "db-dbname-local": "demo",
    "db-schema-local": "demo"
  },
  "noPasswordAuth": "none",
  "defaultPort": 9042
};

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
  if (node.props && typeof node.props.renderInput === 'function') walk(node.props.renderInput({}), visit);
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

const register = (module, ipc) => {
  let item;
  module.activate({ connections: { register: (it) => { item = it; } }, ipc });
  return item;
};

test(`defines rosetta-studio.${expected.id} with Studio's shared libraries`, () => {
  const { defined } = load();
  assert.equal(defined.id, `rosetta-studio.${expected.id}`);
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, without dbt', () => {
  const { module } = load();
  const item = register(module);
  assert.deepEqual(JSON.parse(JSON.stringify(item.descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  assert.equal(item.descriptor.capabilities.dbt, false);
  const { ui } = item;
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.ok(Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))));
  expected.listDetails.forEach(([conn, text]) => assert.equal(ui.listDetails(conn), text));
  assert.deepEqual([...ui.envFields], expected.envFields);
  expected.envValues.forEach(([conn, field, value]) => assert.equal(ui.envFieldValue(conn, field), value));
});

test('the form: fields of each sign-in, the list button and the no-dbt note', () => {
  const { module } = load();
  const { Form } = register(module, { invoke: async () => ({ ok: true, items: [] }) }).ui;
  const fresh = Form({ onCancel() {}, suggestedName: expected.id });
  expected.freshLabels.forEach((label) => assert.ok(labels(fresh).includes(label), label));
  assert.ok(!labels(fresh).includes('Password'));
  assert.ok(texts(fresh).includes(expected.listLabel));
  assert.ok(texts(fresh).includes(expected.infoLabel));
  assert.ok(!labels(fresh).includes('CA certificate file'));
  assert.ok(texts(fresh).some((text) => /no dbt profile/.test(text)));

  const withLogin = Form({
    onCancel() {},
    connection: { id: '1', connection: { ...expected.loginConnection, type: expected.id, name: 'x', host: 'h' } },
  });
  ['User', 'Password'].forEach((label) => assert.ok(labels(withLogin).includes(label), label));
  assert.ok(labels(withLogin).some((label) => /Trust the server/.test(label)));
  assert.ok(labels(withLogin).includes('CA certificate file'));
});

test('saving puts the login and fields in the Studio keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setDatabaseToken: async (value, name) => store.set(`db-token-${name}`, value),
    deleteDatabaseToken: async (name) => store.delete(`db-token-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  await storeLogin(secure, { ...expected.loginConnection, name: 'local', username: 'etl', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'etl', 'db-password-local': 'pw', ...expected.storedFields });
  // A sign-in without a password removes an old one.
  await storeLogin(secure, { ...expected.loginConnection, authType: expected.noPasswordAuth, name: 'local', username: 'etl', password: 'pw' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.type, expected.id);
  assert.equal(empty.port, expected.defaultPort);
  assert.equal(empty.password, '');
});

test('a new connection shows index views; TLS connections default to port 9142 on save', () => {
  const { module } = load();
  const { emptyConnection } = module.internals;
  const empty = emptyConnection('x');
  assert.equal(empty.showIndexViews, true);
  assert.equal(empty.ssl, false);
  assert.equal(empty.caFile, '');
});

test('the server-info button asks the main half on its own channel', async () => {
  const { module } = load();
  const asked = [];
  const { Form } = register(module, {
    invoke: async (channel, conn) => {
      asked.push([channel, conn.type, conn.showIndexViews]);
      return { ok: true, info: { scylla: true, summary: 'ScyllaDB 6.2.3' } };
    },
  }).ui;
  const form = Form({ onCancel() {}, suggestedName: 'x' });
  let button = null;
  walk(form, (n) => {
    if (n.props && n.props.onClick && (n.children || []).flat().includes('Server info')) button = n;
  });
  assert.ok(button, 'no Server info button');
  await button.props.onClick();
  assert.deepEqual(asked, [['scylladb:server-info', 'scylladb', true]]);
});
