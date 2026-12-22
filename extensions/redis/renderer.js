// UI half of the Redis extension: the tile, form and icon of a Redis
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.redis',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Redis, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'redis',
      displayName: 'Redis',
      aliases: ['valkey', 'redis-stack', 'redis-cloud', 'elasticache', 'memorydb', 'keydb'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 6379;
    const DEFAULT_SAMPLE_LIMIT = 10000;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlJlZGlzPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjQjgzQTJFIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjU1Ij48ZWxsaXBzZSBjeD0iMTIiIGN5PSI1IiByeD0iNiIgcnk9IjIiLz48cGF0aCBkPSJNNiA1djMuNWMwIDEuMSAyLjcgMiA2IDJzNi0uOSA2LTJWNSIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNy41IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5SRFM8L3RleHQ+PC9zdmc+Cg==';

    const ADVANCED_FIELDS = [
      {
        name: 'keyPattern',
        label: 'Keys shown in the Data tree',
        helperText: 'A SCAN MATCH pattern, such as user:* or app:{prod}:*. Empty: * (every key).',
      },
      {
        name: 'sampleLimit',
        label: 'Keys sampled for the Data tree',
        helperText: 'The Data tree reads at most this many keys (with SCAN, never KEYS). 10000 by default.',
      },
    ];

    const LIST_CHANNEL = 'redis:list-databases';
    const URI_PREFIX = /^(redis|rediss|valkey|valkeys):\/\//i;
    // The 16 databases of a default server, until the server is asked.
    const DEFAULT_DATABASES = Array.from({ length: 16 }, (_v, db) => ({ value: String(db), label: `db${db}` }));

    const emptyConnection = (name) => ({
      type: 'redis',
      name: name || '',
      connectionString: '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: '',
      password: '',
      database: 0,
      ssl: false,
      trustServerCertificate: false,
      keyPattern: '',
      sampleLimit: DEFAULT_SAMPLE_LIMIT,
    });

    const decode = (value) => {
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    };

    // Takes the user name, password and database out of a pasted connection
    // string, so the password is kept in Studio's keystore and never in the
    // saved string: rediss://ada:secret@cache.example.com:6380/2 becomes
    // rediss://cache.example.com:6380, user ada, password secret, database 2.
    const splitLogin = (uri) => {
      const text = String(uri || '').trim();
      const match = /^((?:redis|rediss|valkey|valkeys):\/\/)(?:([^@/?#]*)@)?([^/?#]*)(?:\/(\d*))?([?#].*)?$/i.exec(text);
      if (!match) return { connectionString: text };
      const [, scheme, userinfo, hostPort, db] = match;
      const result = { connectionString: `${scheme}${hostPort}`, tls: /^(rediss|valkeys):\/\/$/i.test(scheme) };
      if (userinfo !== undefined) {
        const colon = userinfo.indexOf(':');
        result.username = decode(colon < 0 ? userinfo : userinfo.slice(0, colon));
        result.password = colon < 0 ? undefined : decode(userinfo.slice(colon + 1));
        // redis://:secret@host has a password and no user name.
        if (colon < 0 && !result.password) {
          result.password = result.username;
          result.username = '';
        }
      }
      if (db) result.database = Number(db);
      return result;
    };

    // What is saved: trimmed text, numbers as numbers, the login and the
    // database out of the connection string.
    const normalize = (form) => {
      const result = {
        ...form,
        type: 'redis',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        username: String(form.username || '').trim(),
        password: form.password == null ? '' : String(form.password),
        database: Number(form.database) || 0,
        ssl: Boolean(form.ssl),
        keyPattern: String(form.keyPattern || '').trim(),
        sampleLimit: Number(form.sampleLimit) > 0 ? Math.floor(Number(form.sampleLimit)) : DEFAULT_SAMPLE_LIMIT,
      };
      const login = splitLogin(form.connectionString);
      result.connectionString = login.connectionString;
      if (login.tls) result.ssl = true;
      if (login.username) result.username = login.username;
      if (login.password !== undefined && login.password !== '') result.password = login.password;
      if (login.database !== undefined) result.database = login.database;
      result.trustServerCertificate = Boolean(result.ssl && form.trustServerCertificate);
      return result;
    };

    // The server a connection names, for lists.
    const targetOf = (conn) => {
      const uri = String(conn.connectionString || '').trim();
      if (uri) {
        const match = /^(?:redis|rediss|valkey|valkeys):\/\/(?:[^@/]*@)?([^/?#]*)/i.exec(uri);
        return match ? match[1] : uri;
      }
      return `${conn.host}:${conn.port || DEFAULT_PORT}`;
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // field removes an old value.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'redis' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [databases, setDatabases] = React.useState(DEFAULT_DATABASES);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Redis did not answer PONG.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };
      // A pasted string with a login or a database fills those fields at once.
      const setConnectionString = (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => {
          const login = splitLogin(value);
          if (login.password === undefined && login.database === undefined && !login.username) {
            return { ...previous, connectionString: value, ssl: previous.ssl || Boolean(login.tls) };
          }
          return {
            ...previous,
            connectionString: login.connectionString,
            username: login.username || previous.username,
            password: login.password !== undefined && login.password !== '' ? login.password : previous.password,
            database: login.database !== undefined ? login.database : previous.database,
            ssl: previous.ssl || Boolean(login.tls),
          };
        });
      };

      const usesString = Boolean(String(form.connectionString || '').trim());
      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the server's databases and their key counts.
      const list = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setDatabases(answer.items.map((item) => ({ value: String(item.value), label: item.label })));
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      function checkbox(name, label) {
        return h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });
      }

      const renderField = (spec) => {
        if (spec.type === 'checkbox') return checkbox(spec.name, spec.label);
        return h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
          placeholder: spec.placeholder,
        });
      };

      const reachable = usesString ? URI_PREFIX.test(String(form.connectionString).trim()) : Boolean(String(form.host || '').trim());

      const current = String(Number(form.database) || 0);
      const options = databases.some((item) => item.value === current) ? databases : [...databases, { value: current, label: `db${current}` }];
      const databaseRow = h(
        Mui.Box,
        { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
        h(
          Mui.TextField,
          {
            key: 'database',
            select: true,
            label: 'Database',
            value: current,
            onChange: (event) => change('database', Number(event.target.value) || 0),
            size: 'small',
            sx: { flex: 1 },
            helperText: 'The database index commands run in (SELECT). Redis Cloud and cluster servers have only 0.',
          },
          ...options.map((item) => h(Mui.MenuItem, { key: item.value, value: item.value }, item.label)),
        ),
        h(
          Mui.Button,
          {
            key: 'list',
            type: 'button',
            size: 'small',
            variant: 'outlined',
            onClick: list,
            disabled: !ipc || listing || !reachable,
            sx: { mt: 0.5, whiteSpace: 'nowrap' },
          },
          listing ? 'Listing...' : 'List databases',
        ),
      );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Redis Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          h(Mui.TextField, {
            key: 'connectionString',
            label: 'Connection string',
            value: form.connectionString == null ? '' : form.connectionString,
            onChange: setConnectionString,
            size: 'small',
            placeholder: 'rediss://default:password@redis-12345.example.cloud.redislabs.com:12345',
            helperText:
              'Optional: redis:// or rediss:// (TLS). When set, Host and Port are not used. A user name, password and /database in it move to the fields below.',
          }),
          !usesString && renderField({ name: 'host', label: 'Host', required: true }),
          !usesString && renderField({ name: 'port', label: 'Port', helperText: '6379 by default' }),
          renderField({ name: 'username', label: 'User', helperText: 'Optional: an ACL user (Redis 6 and later). Empty: the default user.' }),
          renderField({ name: 'password', label: 'Password', type: 'password', helperText: 'Empty when the server needs no password' }),
          databaseRow,
          checkbox('ssl', usesString ? 'Use TLS (always on with rediss://)' : 'Use TLS'),
          form.ssl && checkbox('trustServerCertificate', 'Skip certificate check (self-signed, not checked)'),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? ADVANCED_FIELDS.map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects with the official Redis client for Node.js (node-redis), bundled in the extension. Queries are Redis commands as in redis-cli, one per line, such as HGETALL user:1 or SCAN 0 MATCH user:* COUNT 100. FLUSHALL, FLUSHDB, SHUTDOWN, DEBUG, MONITOR and SUBSCRIBE are not run. There is no dbt adapter for Redis, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#B83A2E',
            Form: ConnectionForm,
            listDetails: (conn) => `${targetOf(conn)}/${Number(conn.database) || 0}`,
            // No dbt profile and no Rosetta: nothing is set before a dbt or
            // Rosetta command.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, splitLogin },
    };
  },
);
