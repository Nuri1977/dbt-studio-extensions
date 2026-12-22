// UI half of the TDengine extension: the tile, form and icon of a TDengine
// connection (taosAdapter's REST API). A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.tdengine',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // TDengine, so the connection has no dbt profile.
    const descriptor = {
      type: 'tdengine',
      displayName: 'TDengine',
      aliases: ['taos', 'tdengine-cloud', 'taosdata'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 6041;
    const DEFAULT_USER = 'root';

    // A plain tile drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlREZW5naW5lPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjMUM2RkI4Ii8+PHBhdGggZD0iTTQgMTAuNUw3LjUgN0wxMC41IDlMMTQgNC41TDE3IDcuNUwyMCA1LjUiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgb3BhY2l0eT0iMC43NSIvPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3LjUiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPlREPC90ZXh0Pjwvc3ZnPgo=';

    const LIST_CHANNEL = 'tdengine:list-databases';

    const emptyConnection = (name) => ({
      type: 'tdengine',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      authType: 'basic',
      username: DEFAULT_USER,
      password: '',
      token: '',
      database: '',
      showSubtables: false,
    });

    // What is saved: trimmed text, numbers as numbers, only the sign-in
    // that is used.
    const normalize = (form) => {
      const authType = form.authType === 'token' ? 'token' : 'basic';
      return {
        ...form,
        type: 'tdengine',
        host: String(form.host || '')
          .trim()
          .replace(/^[a-z+]+:\/\//i, '')
          .replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        authType,
        username: authType === 'basic' ? String(form.username || '').trim() || DEFAULT_USER : '',
        password: authType === 'basic' && form.password != null ? String(form.password) : '',
        token: authType === 'token' ? String(form.token || '').trim() : '',
        database: String(form.database || '').trim(),
        showSubtables: Boolean(form.showSubtables),
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value removes an old one. A token is kept as the password.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.authType === 'token' ? conn.token : conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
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
        ...(saved && saved.type === 'tdengine' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'TDengine did not answer.' }),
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

      const field = (spec) =>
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

      const token = form.authType === 'token';
      const reachable = Boolean(String(form.host || '').trim()) && (!token || Boolean(String(form.token || '').trim()));

      const authSelect = h(
        Mui.TextField,
        {
          key: 'authType',
          select: true,
          label: 'Sign-in',
          value: token ? 'token' : 'basic',
          onChange: set('authType'),
          size: 'small',
        },
        h(Mui.MenuItem, { key: 'basic', value: 'basic' }, 'User and password'),
        h(Mui.MenuItem, { key: 'token', value: 'token' }, 'Cloud token'),
      );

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
              helperText: 'The database a query runs in. Empty: name tables as database.table or start with USE <database>;. The Data tree shows every database.',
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
          title: 'TDengine Connection',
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
          field({ name: 'host', label: 'Host', required: true, helperText: 'Where taosAdapter (the REST service) runs' }),
          field({ name: 'port', label: 'Port', helperText: 'REST port, 6041 by default (not the native port 6030)' }),
          checkbox('ssl', 'Use HTTPS'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          authSelect,
          !token && field({ name: 'username', label: 'User', required: true, helperText: 'root by default' }),
          !token && field({ name: 'password', label: 'Password', type: 'password', helperText: 'taosdata for root on a new server' }),
          token && field({ name: 'token', label: 'Token', type: 'password', required: true, helperText: 'The token from the cloud console, sent as ?token=' }),
          databaseRow,
          checkbox('showSubtables', 'Show subtables in the Data tree (up to 1,000 per database)'),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to TDengine over its REST API with no driver to install. Queries are TDengine SQL, such as SELECT _wstart, AVG(current) FROM meters INTERVAL(5m). Super tables show in the Data tree with their tags marked. There is no dbt adapter for TDengine, so this connection has no dbt profile.',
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
            accentColor: '#1C6FB8',
            Form: ConnectionForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}${conn.database ? `/${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
