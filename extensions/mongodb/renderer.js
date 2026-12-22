// UI half of the MongoDB extension: the tile, form and icon of a MongoDB
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.mongodb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for MongoDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'mongodb',
      displayName: 'MongoDB',
      aliases: ['mongo', 'atlas', 'mongodb-atlas'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 27017;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk1vbmdvREI8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMxM0FBNTIiLz48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS40IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNTUiPjxlbGxpcHNlIGN4PSIxMiIgY3k9IjUiIHJ4PSI2IiByeT0iMiIvPjxwYXRoIGQ9Ik02IDV2My41YzAgMS4xIDIuNyAyIDYgMnM2LS45IDYtMlY1Ii8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3LjUiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPk1EQjwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in', fields: [] },
      {
        value: 'password',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true },
          { name: 'password', label: 'Password', type: 'password', required: true },
          {
            name: 'authSource',
            label: 'Authentication database',
            helperText: 'Where the user is defined: admin by default (Atlas users too)',
          },
        ],
      },
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    const ADVANCED_FIELDS = [
      {
        name: 'directConnection',
        type: 'checkbox',
        label: 'Direct connection (talk to this one server, not its replica set)',
      },
      {
        name: 'databaseFilter',
        label: 'Databases shown in the Data tree',
        helperText: 'Optional: names separated by commas. Empty shows every database but admin, config and local.',
      },
    ];

    const LIST_CHANNEL = 'mongodb:list-databases';
    const URI_PREFIX = /^mongodb(\+srv)?:\/\//i;

    const emptyConnection = (name) => ({
      type: 'mongodb',
      name: name || '',
      connectionString: '',
      host: 'localhost',
      port: DEFAULT_PORT,
      authType: 'none',
      username: '',
      password: '',
      authSource: '',
      database: '',
      ssl: false,
      trustServerCertificate: false,
      directConnection: false,
      databaseFilter: '',
    });

    // Takes a user name and password out of a pasted connection string, so
    // the password is kept in Studio's keystore and never in the saved
    // string: mongodb+srv://ada:secret@cluster0.example.net/shop becomes
    // mongodb+srv://cluster0.example.net/shop, user ada, password secret.
    const splitLogin = (uri) => {
      const text = String(uri || '').trim();
      const match = /^(mongodb(?:\+srv)?:\/\/)([^@/?]*)@(.*)$/i.exec(text);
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
    // connection string, and no secret of a sign-in that is not chosen.
    const normalize = (form) => {
      const result = {
        ...form,
        type: 'mongodb',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        databaseFilter: String(form.databaseFilter || '').trim(),
        authSource: String(form.authSource || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        directConnection: Boolean(form.directConnection),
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
        result.authSource = '';
      }
      return result;
    };

    // The servers a connection names, for lists.
    const targetOf = (conn) => {
      const uri = String(conn.connectionString || '').trim();
      if (uri) {
        const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]*)/i.exec(uri);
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
        ...(saved && saved.type === 'mongodb' ? saved : {}),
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'MongoDB did not answer.' }),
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
      // A pasted string with a login fills User and Password at once.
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
            ssl: previous.ssl || /^mongodb\+srv:/i.test(value),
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
              helperText: 'Where db.<collection> commands run. Empty: the one in the connection string, or test',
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
          title: 'MongoDB Connection',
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
            placeholder: 'mongodb+srv://cluster0.example.mongodb.net/',
            helperText:
              'Optional: mongodb:// or mongodb+srv:// (Atlas). When set, Host and Port are not used. A user name and password in it move to the fields below.',
          }),
          !usesString && renderField({ name: 'host', label: 'Host', required: true, helperText: 'One or more hosts, separated by commas (host or host:port)' }),
          !usesString && renderField({ name: 'port', label: 'Port', helperText: '27017 by default' }),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          databaseRow,
          checkbox('ssl', usesString ? 'Use TLS (always on with mongodb+srv://)' : 'Use TLS'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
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
            'Studio connects with the official MongoDB Node.js driver, bundled in the extension. Queries are mongosh-style commands, such as db.orders.find({ status: "paid" }).limit(10), or a JSON command document. There is no dbt adapter for MongoDB, so this connection has no dbt profile.',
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
            accentColor: '#13AA52',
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
