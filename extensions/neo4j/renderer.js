// UI half of the Neo4j extension: the tile, form and icon of a Neo4j
// connection (also Neo4j AuraDB and Memgraph, over Bolt). A plain script in
// AMD shape, written without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.neo4j',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Neo4j, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'neo4j',
      displayName: 'Neo4j',
      aliases: ['neo4j-aura', 'auradb', 'aura', 'cypher', 'bolt', 'memgraph'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 7687;
    const DEFAULT_USER = 'neo4j';
    const DEFAULT_DATABASE = 'neo4j';

    // A neutral graph mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk5lbzRqPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjMUY2RkIyIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuMiIgb3BhY2l0eT0iMC42Ij48cGF0aCBkPSJNNiA2LjVMMTIgNC41TDE4IDYuNSIvPjwvZz48ZyBmaWxsPSIjRkZGRkZGIiBvcGFjaXR5PSIwLjgiPjxjaXJjbGUgY3g9IjYiIGN5PSI2LjUiIHI9IjEuNiIvPjxjaXJjbGUgY3g9IjEyIiBjeT0iNC41IiByPSIxLjYiLz48Y2lyY2xlIGN4PSIxOCIgY3k9IjYuNSIgcj0iMS42Ii8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3LjUiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPk40SjwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      {
        value: 'password',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true, helperText: 'neo4j by default' },
          { name: 'password', label: 'Password', type: 'password', required: true },
        ],
      },
      { value: 'none', label: 'No sign-in (Memgraph, or Neo4j with auth off)', fields: [] },
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    const ADVANCED_FIELDS = [
      {
        name: 'directConnection',
        type: 'checkbox',
        label: 'Direct connection (bolt://: one server, no routing; needed for Memgraph)',
      },
      {
        name: 'readOnly',
        type: 'checkbox',
        label: 'Read-only sessions (route queries to readers; writes are refused)',
      },
    ];

    const LIST_CHANNEL = 'neo4j:list-databases';
    const URI_PREFIX = /^(neo4j|neo4j\+s|neo4j\+ssc|bolt|bolt\+s|bolt\+ssc):\/\/[^/?#]+/i;

    const emptyConnection = (name) => ({
      type: 'neo4j',
      name: name || '',
      connectionString: '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      directConnection: false,
      authType: 'password',
      username: DEFAULT_USER,
      password: '',
      database: DEFAULT_DATABASE,
      readOnly: false,
    });

    // Takes a user name and password out of a pasted URI, so the password is
    // kept in Studio's keystore and never in the saved URI:
    // neo4j+s://ada:secret@abc.databases.neo4j.io becomes
    // neo4j+s://abc.databases.neo4j.io, user ada, password secret.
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
        type: 'neo4j',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        directConnection: Boolean(form.directConnection),
        readOnly: Boolean(form.readOnly),
      };
      const login = splitLogin(form.connectionString);
      result.connectionString = login.connectionString;
      if (login.username !== undefined) {
        result.authType = 'password';
        result.username = login.username;
        if (login.password !== undefined) result.password = login.password;
      }
      result.authType = AUTH_OPTIONS.some((option) => option.value === result.authType) ? result.authType : 'password';
      if (result.authType === 'password') {
        result.username = String(result.username || '').trim() || DEFAULT_USER;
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

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'neo4j' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [items, setItems] = React.useState([]);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Neo4j did not answer.' }),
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

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : AUTH_OPTIONS[0].value;
      const authFields = authFieldsOf(authType);
      const usesString = Boolean(String(form.connectionString || '').trim());

      const toSave = () => normalize({ ...form, authType });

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
        });
      };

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
              helperText: 'neo4j by default. Empty: the server\'s default database (Memgraph: memgraph)',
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
          title: 'Neo4j Connection',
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
            placeholder: 'neo4j+s://xxxxxxxx.databases.neo4j.io',
            helperText:
              'Optional: neo4j://, neo4j+s:// (AuraDB), bolt:// or bolt+s://. When set, Host, Port and encryption come from it. A user name and password in it move to the fields below.',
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
          ...(showAdvanced ? ADVANCED_FIELDS.filter((spec) => !(usesString && spec.name === 'directConnection')).map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over Bolt with the official Neo4j JavaScript driver, bundled in the extension. Queries are Cypher, such as MATCH (n:Person) RETURN n.name LIMIT 10. Node labels and relationship types show in the Data tree. There is no dbt adapter for Neo4j, so this connection has no dbt profile.',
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
            accentColor: '#1F6FB2',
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
      internals: { storeLogin, emptyConnection, normalize, splitLogin, AUTH_OPTIONS },
    };
  },
);
