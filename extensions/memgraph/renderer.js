// UI half of the Memgraph extension: the tile, form and icon of a Memgraph
// connection over Bolt. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.memgraph',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Memgraph, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'memgraph',
      displayName: 'Memgraph',
      aliases: ['memgraph-cloud', 'memgraph-mage', 'mage'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 7687;

    // A plain tile drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk1lbWdyYXBoPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjQzIxODVCIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuMiIgb3BhY2l0eT0iMC42Ij48cGF0aCBkPSJNNS41IDdMOS41IDQuNUwxNC41IDdMMTguNSA0LjUiLz48L2c+PGcgZmlsbD0iI0ZGRkZGRiIgb3BhY2l0eT0iMC44NSI+PGNpcmNsZSBjeD0iNS41IiBjeT0iNyIgcj0iMS41Ii8+PGNpcmNsZSBjeD0iOS41IiBjeT0iNC41IiByPSIxLjUiLz48Y2lyY2xlIGN4PSIxNC41IiBjeT0iNyIgcj0iMS41Ii8+PGNpcmNsZSBjeD0iMTguNSIgY3k9IjQuNSIgcj0iMS41Ii8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI4IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5NRzwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in (Memgraph\'s default, until a user is created)', fields: [] },
      {
        value: 'password',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true },
          { name: 'password', label: 'Password', type: 'password', required: true },
        ],
      },
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    const LIST_CHANNEL = 'memgraph:list-databases';
    const INFO_CHANNEL = 'memgraph:server-info';
    const URI_PREFIX = /^(bolt|bolt\+s|bolt\+ssc|neo4j|neo4j\+s|neo4j\+ssc):\/\/[^/?#]+/i;

    const emptyConnection = (name) => ({
      type: 'memgraph',
      name: name || '',
      connectionString: '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      authType: 'none',
      username: '',
      password: '',
      database: '',
    });

    // Takes a user name and password out of a pasted URI, so the password is
    // kept in Studio's keystore and never in the saved URI:
    // bolt+s://ada:secret@host:7687 becomes bolt+s://host:7687, user ada,
    // password secret.
    const splitLogin = (uri) => {
      const text = String(uri || '').trim();
      const match = /^([a-z0-9+]+:\/\/)([^@/?#]*)@(.*)$/i.exec(text);
      if (!match) return { connectionString: text };
      const [, scheme, userinfo, rest] = match;
      const colon = userinfo.indexOf(':');
      const decode = (value) => {
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      };
      return {
        connectionString: `${scheme}${rest}`,
        username: decode(colon < 0 ? userinfo : userinfo.slice(0, colon)),
        password: colon < 0 ? undefined : decode(userinfo.slice(colon + 1)),
      };
    };

    // What is saved: trimmed text, numbers as numbers, the login out of the
    // URI, and no secret of a sign-in that is not chosen.
    const normalize = (form) => {
      const result = {
        ...form,
        type: 'memgraph',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
      };
      const login = splitLogin(form.connectionString);
      result.connectionString = login.connectionString;
      if (login.username !== undefined) {
        result.authType = 'password';
        result.username = login.username;
        if (login.password !== undefined) result.password = login.password;
      }
      result.authType = AUTH_OPTIONS.some((option) => option.value === result.authType) ? result.authType : 'none';
      if (result.authType === 'password') {
        result.username = String(result.username || '').trim();
      } else {
        result.username = '';
        result.password = '';
      }
      return result;
    };

    // The server a connection names, for lists.
    const targetOf = (conn) => {
      const uri = String(conn.connectionString || '').trim();
      if (uri) {
        const match = /^[a-z0-9+]+:\/\/(?:[^@/?#]*@)?([^/?#]*)/i.exec(uri);
        return match ? match[1] : uri;
      }
      return `${conn.host}:${conn.port || DEFAULT_PORT}`;
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. A
    // sign-in without a password removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const fields = authFieldsOf(conn.authType).map((field) => field.name);
      await put(fields.includes('username') ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(fields.includes('password') ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // The line the Server info button shows.
    const infoText = (info) => (info && info.summary) || 'Memgraph';

    // Set by activate: how the form asks the main half for databases and
    // server info.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'memgraph' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [items, setItems] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [asking, setAsking] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : AUTH_OPTIONS[0].value;
      const authFields = authFieldsOf(authType);
      const usesString = Boolean(String(form.connectionString || '').trim());
      const toSave = () => normalize({ ...form, authType });

      // Asks the main half what the server is (version, storage mode,
      // isolation level, replication role, memory) and shows it in one line.
      const askInfo = async (prefix) => {
        if (!ipc) return;
        setAsking(true);
        try {
          const answer = await ipc.invoke(INFO_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: prefix ? 'success' : 'error', text: `${prefix || ''}Server info: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({ severity: 'success', text: `${prefix || ''}${infoText(answer.info)}` });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Server info: ${(error && error.message) || error}` });
        } finally {
          setAsking(false);
        }
      };

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) => {
          if (ok === true) askInfo('Connected. ');
          else setStatus({ severity: 'error', text: 'Memgraph did not answer.' });
        },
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
      // A pasted URI with a login fills User and Password at once.
      const setConnectionString = (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => {
          const login = splitLogin(value);
          if (login.username === undefined || login.password === undefined) return { ...previous, connectionString: value };
          return {
            ...previous,
            connectionString: login.connectionString,
            authType: 'password',
            username: login.username,
            password: login.password,
          };
        });
      };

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

      // Asks the main half for the databases.
      const list = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setItems(answer.items);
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

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const reachable =
        (usesString ? URI_PREFIX.test(String(form.connectionString).trim()) : Boolean(String(form.host || '').trim())) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      const databaseRow = h(
        Mui.Box,
        { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
        h(Mui.Autocomplete, {
          freeSolo: true,
          options: items,
          inputValue: form.database == null ? '' : String(form.database),
          onInputChange: (_event, value) => change('database', value || ''),
          sx: { flex: 1 },
          renderInput: (params) =>
            h(Mui.TextField, {
              ...params,
              label: 'Database',
              size: 'small',
              helperText: 'Empty: memgraph, the default. Other databases exist with multi-tenancy (Enterprise).',
            }),
        }),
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
          title: 'Memgraph Connection',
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
            label: 'Connection URI',
            value: form.connectionString == null ? '' : form.connectionString,
            onChange: setConnectionString,
            size: 'small',
            placeholder: 'bolt+s://xxxxxxxx.memgraph.cloud:7687',
            helperText:
              'Optional: bolt://, bolt+s:// or bolt+ssc:// (one server), or neo4j:// / neo4j+s:// for an HA cluster\'s coordinators. When set, Host, Port and encryption come from it. A user name and password in it move to the fields below.',
          }),
          !usesString && renderField({ name: 'host', label: 'Host', required: true }),
          !usesString && renderField({ name: 'port', label: 'Port', helperText: 'Bolt port, 7687 by default' }),
          !usesString && checkbox('ssl', 'Use encryption (TLS)'),
          !usesString && form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          databaseRow,
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over Bolt with the official Neo4j JavaScript driver, bundled in the extension. Queries are Memgraph\'s Cypher, such as MATCH (a:Airport)-[f:FLIGHT]->(b) RETURN a.code, f.flight_no, b.code LIMIT 10. Labels, edge types, indexes, constraints, triggers and streams show in the Data tree. There is no dbt adapter for Memgraph, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || asking || !reachable,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'info',
                type: 'button',
                variant: 'outlined',
                onClick: () => askInfo(''),
                disabled: !ipc || asking || !reachable,
              },
              asking ? 'Asking...' : 'Server info',
            ),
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
            accentColor: '#C2185B',
            Form: ConnectionForm,
            listDetails: (conn) => `${targetOf(conn)}${conn.database ? `/${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, splitLogin, infoText, AUTH_OPTIONS },
    };
  },
);
