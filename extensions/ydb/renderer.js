// UI half of the YDB extension: the tile, form and icon of a YDB connection.
// A plain script in AMD shape, written without a build step so the
// extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.ydb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'ydb',
      displayName: 'YDB',
      aliases: ['yandex database', 'ydb.tech', 'ydb-platform'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPllEQjwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzNENEY2NiIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PGVsbGlwc2UgY3g9IjEyIiBjeT0iNi41IiByeD0iNiIgcnk9IjIuNSIvPjxwYXRoIGQ9Ik02IDYuNXYxMWMwIDEuNCAyLjcgMi41IDYgMi41czYtMS4xIDYtMi41di0xMSIvPjxwYXRoIGQ9Ik02IDEyYzAgMS40IDIuNyAyLjUgNiAyLjVzNi0xLjEgNi0yLjUiLz48L2c+PC9zdmc+Cg==';

    const DEFAULT_PORT = 2136;
    const DEFAULT_TLS_PORT = 2135;
    const DEFAULT_DATABASE = '/local';

    const AUTH_OPTIONS = [
      { value: 'anonymous', label: 'No sign-in (anonymous)' },
      { value: 'static', label: 'User name and password' },
      { value: 'token', label: 'Access token' },
    ];

    const authFieldsOf = (authType) => {
      switch (authType) {
        case 'static':
          return [
            { name: 'username', label: 'User', required: true, helperText: 'A YDB user (root on a fresh cluster)' },
            { name: 'password', label: 'Password', type: 'password', helperText: 'The user’s password' },
          ];
        case 'token':
          return [
            {
              name: 'token',
              label: 'Access token',
              type: 'password',
              required: true,
              helperText: 'An IAM or OAuth token, sent as the x-ydb-auth-ticket header',
            },
          ];
        default:
          return [];
      }
    };

    const emptyConnection = (name) => ({
      type: 'ydb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      caFile: '',
      database: DEFAULT_DATABASE,
      authType: 'anonymous',
      username: '',
      password: '',
      token: '',
      schema: '',
      skipDiscovery: false,
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of other sign-ins are removed,
    // so an old password is not handed to dbt after a switch to a token.
    // dbname is the database path, schema the folder dbt builds models in.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.authType || 'anonymous';
      await put(authType === 'static' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'static' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in,
    // only the secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'anonymous';
      const ssl = Boolean(form.ssl);
      let database = String(form.database || '').trim().replace(/\/+$/, '');
      if (database && !database.startsWith('/')) database = `/${database}`;
      return {
        ...form,
        type: 'ydb',
        host: String(form.host || '').trim().replace(/^grpcs?:\/\//i, ''),
        port: Number(form.port) || (ssl ? DEFAULT_TLS_PORT : DEFAULT_PORT),
        ssl,
        caFile: ssl ? String(form.caFile || '').trim() : '',
        database: database || DEFAULT_DATABASE,
        authType,
        username: authType === 'static' ? String(form.username || '').trim() : '',
        password: authType === 'static' ? form.password || '' : '',
        token: authType === 'token' ? String(form.token || '').trim() : '',
        schema: String(form.schema || '').trim().replace(/^\/+|\/+$/g, ''),
        skipDiscovery: Boolean(form.skipDiscovery),
      };
    };

    // Set by activate: how the form asks the main half for folders.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const YdbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'ydb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [folders, setFolders] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'YDB did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          // The usual ports follow the TLS switch: 2136 (grpc), 2135 (grpcs).
          if (field === 'ssl') {
            const port = Number(previous.port);
            if (value && (!port || port === DEFAULT_PORT)) next.port = DEFAULT_TLS_PORT;
            if (!value && (!port || port === DEFAULT_TLS_PORT)) next.port = DEFAULT_PORT;
          }
          return next;
        });
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'anonymous';
      const authFields = authFieldsOf(authType);

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the database's folders.
      const listFolders = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('ydb:list-directories', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list folders: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setFolders(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list folders: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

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

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });

      const reachable =
        Boolean(String(form.host || '').trim()) &&
        Boolean(String(form.database || '').trim()) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'YDB Connection',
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
          renderField({
            name: 'host',
            label: 'Endpoint host',
            required: true,
            helperText: 'Without grpc://. localhost for local-ydb in Docker',
          }),
          renderField({ name: 'port', label: 'Port', helperText: '2136 for grpc, 2135 for grpcs (TLS)' }),
          checkbox('ssl', 'Use TLS (grpcs)'),
          form.ssl &&
            renderField({
              name: 'caFile',
              label: 'CA certificate file (optional)',
              helperText: 'Path to a PEM file, for a self-signed server (local-ydb: /ydb_certs/ca.pem in the container). Empty: the system’s CAs',
            }),
          renderField({
            name: 'database',
            label: 'Database',
            required: true,
            helperText: 'A path: /local for local-ydb; /ru-central1/<cloud>/<database> on Yandex Cloud',
          }),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.Autocomplete, {
              freeSolo: true,
              options: folders,
              inputValue: form.schema == null ? '' : String(form.schema),
              onInputChange: (_event, value) => change('schema', value || ''),
              sx: { flex: 1 },
              renderInput: (params) =>
                h(Mui.TextField, {
                  ...params,
                  label: 'Folder for dbt models',
                  size: 'small',
                  helperText: "dbt's schema: a folder in the database, such as dbt or marts/sales. Empty: the database root",
                }),
            }),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listFolders,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List folders',
            ),
          ),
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
          showAdvanced &&
            checkbox('skipDiscovery', 'Connect only to this endpoint (skip node discovery, for Docker or port forwarding)'),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the YDB driver is inside the extension). dbt also needs the dbt-ydb adapter (Settings > dbt Core).',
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
            accentColor: '#3D4F66',
            Form: YdbForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'grpcs' : 'grpc'}://${conn.host}:${conn.port || (conn.ssl ? DEFAULT_TLS_PORT : DEFAULT_PORT)}${conn.database || DEFAULT_DATABASE}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return String(conn.database || DEFAULT_DATABASE);
              if (field === 'schema') return String(conn.schema || '');
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
