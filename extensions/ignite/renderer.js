// UI half of the Apache Ignite extension: the tile, form and icon of an Ignite
// connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.ignite',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Ignite, so the connection has no dbt profile.
    const descriptor = {
      type: 'ignite',
      displayName: 'Apache Ignite',
      aliases: ['ignite', 'apache-ignite'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 10800;
    const DEFAULT_SCHEMA = 'PUBLIC';

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBJZ25pdGU8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiNCOTFDMUMiLz48cGF0aCBkPSJNNyAxMC41TDEyIDUuNUwxNyAxMC41TDcgMTAuNSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxjaXJjbGUgY3g9IjEyIiBjeT0iNS41IiByPSIxLjgiIGZpbGw9IiNGRkZGRkYiLz48Y2lyY2xlIGN4PSI3IiBjeT0iMTAuNSIgcj0iMS44IiBmaWxsPSIjRkZGRkZGIi8+PGNpcmNsZSBjeD0iMTciIGN5PSIxMC41IiByPSIxLjgiIGZpbGw9IiNGRkZGRkYiLz48dGV4dCB4PSIxMiIgeT0iMjEiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjciIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPklHPC90ZXh0Pjwvc3ZnPgo=';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in', fields: [] },
      {
        value: 'basic',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true, helperText: 'An Ignite user (authenticationEnabled; the first user is ignite)' },
          { name: 'password', label: 'Password', type: 'password', required: true },
        ],
      },
    ];

    const authFieldsOf = (authType) => (AUTH_OPTIONS.find((option) => option.value === authType) || AUTH_OPTIONS[0]).fields;
    const authTypeOf = (value) => (AUTH_OPTIONS.some((option) => option.value === value) ? value : 'none');

    const emptyConnection = (name) => ({
      type: 'ignite',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      authType: 'none',
      username: '',
      password: '',
      schema: DEFAULT_SCHEMA,
      showSystemViews: false,
    });

    // What is saved: trimmed text, the port as a number, and only the
    // secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = authTypeOf(form.authType);
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'ignite',
        host: String(form.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        schema: String(form.schema || '').trim() || DEFAULT_SCHEMA,
        showSystemViews: Boolean(form.showSystemViews),
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        authType,
        username: authType === 'basic' ? String(form.username || '').trim() : '',
        password: authType === 'basic' ? String(form.password || '') : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), where the Rosetta CLI reads it,
    // the way Studio's own forms do on save. A sign-in that does not use a
    // secret removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = authTypeOf(conn.authType);
      await put(authType === 'basic' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'basic' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for the schemas and
    // caches.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const IgniteForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'ignite' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Ignite did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          return next;
        });
      };

      const authType = authTypeOf(form.authType);
      const authFields = authFieldsOf(authType);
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

      // Asks the main half for a list (schemas or caches) and shows it.
      const pick = (channel, what, show) => async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(channel, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${what}: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({ severity: 'success', text: show(answer.items) });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${what}: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };
      const listSchemas = pick('ignite:list-schemas', 'schemas', (items) =>
        items.length ? `Schemas: ${items.join(', ')}` : 'The cluster has no SQL schemas besides SYS.',
      );
      const listCaches = pick('ignite:list-caches', 'caches', (items) =>
        items.length
          ? `Caches: ${items.map((item) => (item.table ? `${item.name} (table ${item.table})` : `${item.name} (key-value only)`)).join(', ')}`
          : 'The cluster has no caches yet.',
      );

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

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const reachable =
        Boolean(String(form.host || '').trim()) && authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Ignite Connection',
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
            label: 'Host',
            required: true,
            helperText: 'A server node with the client connector. Docker: localhost',
          }),
          renderField({ name: 'port', label: 'Port', helperText: 'The thin client port: 10800' }),
          checkbox('ssl', 'Use TLS (when the client connector has sslEnabled)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          renderField({
            name: 'schema',
            label: 'Schema',
            helperText: 'Where unqualified table names are looked up: PUBLIC, or a cache\'s own schema',
          }),
          h(
            Mui.Box,
            { key: 'pickers', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              { key: 'list-schemas', type: 'button', size: 'small', variant: 'outlined', onClick: listSchemas, disabled: !ipc || listing || !reachable },
              listing ? 'Listing...' : 'List schemas',
            ),
            h(
              Mui.Button,
              { key: 'list-caches', type: 'button', size: 'small', variant: 'outlined', onClick: listCaches, disabled: !ipc || listing || !reachable },
              'List caches',
            ),
          ),
          checkbox('showSystemViews', 'Show the SYS system views in the Data tree', toggle('showSystemViews')),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Ignite thin client protocol (Ignite 2.x, port 10800), with no driver to install. The SQL Editor runs Ignite SQL. There is no maintained dbt adapter for Ignite, so the connection has no dbt profile.',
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
            accentColor: '#B91C1C',
            Form: IgniteForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.schema || DEFAULT_SCHEMA}${conn.ssl ? ' (TLS)' : ''}`,
            // No dbt profile, so no fields to set before dbt runs (the
            // login reaches the Rosetta CLI from the keystore).
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, AUTH_OPTIONS },
    };
  },
);
