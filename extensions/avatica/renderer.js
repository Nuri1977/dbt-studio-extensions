// UI half of the Apache Calcite Avatica extension: the tile, form and icon
// of an Avatica connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.avatica',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Avatica, so the connection has no dbt profile.
    const descriptor = {
      type: 'avatica',
      displayName: 'Apache Calcite Avatica',
      aliases: ['avatica', 'calcite-avatica', 'apache-avatica', 'avatica-server'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 8765;

    // A neutral mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBDYWxjaXRlIEF2YXRpY2E8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMwRjc2NkUiLz48cGF0aCBkPSJNNCA3LjVoMTEiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNMTMgNC41bDMgMy0zIDMiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMjAgMTIuNUg5IiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjc1Ii8+PHBhdGggZD0iTTExIDkuNWwtMyAzIDMgMyIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgb3BhY2l0eT0iMC43NSIvPjx0ZXh0IHg9IjEyIiB5PSIyMiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+QVY8L3RleHQ+PC9zdmc+Cg==';

    const SERIALIZATIONS = [
      { value: 'json', label: 'JSON' },
      { value: 'protobuf', label: 'Protobuf' },
    ];

    const AUTH_OPTIONS = [
      { value: 'none', label: 'None', fields: [] },
      {
        value: 'basic',
        label: 'HTTP Basic',
        fields: [
          { name: 'httpUser', label: 'HTTP user', required: true, helperText: 'The server\'s own sign-in (avatica_user), not the database user' },
          { name: 'httpPassword', label: 'HTTP password', type: 'password', required: true },
        ],
      },
      {
        value: 'digest',
        label: 'HTTP Digest',
        fields: [
          { name: 'httpUser', label: 'HTTP user', required: true, helperText: 'The server\'s own sign-in (avatica_user), not the database user' },
          { name: 'httpPassword', label: 'HTTP password', type: 'password', required: true },
        ],
      },
    ];

    const authFieldsOf = (authType) => (AUTH_OPTIONS.find((option) => option.value === authType) || AUTH_OPTIONS[0]).fields;
    const authTypeOf = (value) => (AUTH_OPTIONS.some((option) => option.value === value) ? value : 'none');
    const serializationOf = (value) => (SERIALIZATIONS.some((option) => option.value === value) ? value : 'json');

    const emptyConnection = (name) => ({
      type: 'avatica',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      basePath: '',
      ssl: false,
      trustServerCertificate: false,
      serialization: 'json',
      username: '',
      password: '',
      authType: 'none',
      httpUser: '',
      httpPassword: '',
      schema: '',
      showSystemSchemas: false,
    });

    // What is saved: trimmed text, the port as a number, and only the HTTP
    // secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = authTypeOf(form.authType);
      const ssl = Boolean(form.ssl);
      const signedIn = authType !== 'none';
      return {
        ...form,
        type: 'avatica',
        host: String(form.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        basePath: String(form.basePath || '').trim().replace(/^\/+$/, ''),
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        serialization: serializationOf(form.serialization),
        username: String(form.username || '').trim(),
        password: String(form.password || ''),
        authType,
        httpUser: signedIn ? String(form.httpUser || '').trim() : '',
        httpPassword: signedIn ? String(form.httpPassword || '') : '',
        schema: String(form.schema || '').trim(),
        showSystemSchemas: Boolean(form.showSystemSchemas),
      };
    };

    // Puts the database login in Studio's keystore (db-user-<name>,
    // db-password-<name>), where the Rosetta CLI reads it, the way Studio's
    // own forms do on save. An empty value removes an old one.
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

    // Set by activate: how the form asks the main half for the schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const AvaticaForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'avatica' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [schemas, setSchemas] = React.useState([]);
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
              : { severity: 'error', text: 'The Avatica server did not answer.' },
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

      // Asks the main half for the schemas and shows them with the
      // database's product and version.
      const listSchemas = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('avatica:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            const items = answer.items || [];
            setSchemas(items);
            const version = answer.version ? `${answer.version}. ` : '';
            setStatus({
              severity: 'success',
              text: `${version}${items.length ? `Schemas: ${items.join(', ')}` : 'No schemas outside the system ones.'}`,
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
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

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const select = (name, label, value, options, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value, onChange: set(name), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      const reachable =
        Boolean(String(form.host || '').trim()) && authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      // The schema field: a list once List schemas has answered, free text
      // before.
      const schemaOptions = [{ value: '', label: 'All schemas' }, ...schemas.map((name) => ({ value: name, label: name }))];
      if (form.schema && !schemas.includes(form.schema)) schemaOptions.push({ value: form.schema, label: form.schema });
      const schemaField = schemas.length
        ? select('schema', 'Schema in the Data tree', form.schema || '', schemaOptions, 'All schemas, or only this one (for a server with many)')
        : renderField({ name: 'schema', label: 'Schema in the Data tree', helperText: 'Empty for all schemas; List schemas offers the names' });

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Calcite Avatica Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'The Avatica server. Docker: localhost' }),
          renderField({ name: 'port', label: 'Port', helperText: 'The Avatica server port: 8765 by default' }),
          renderField({
            name: 'basePath',
            label: 'Base path',
            helperText: 'Empty unless the server answers under a path (Apache Druid: druid/v2/sql/avatica)',
          }),
          select(
            'serialization',
            'Serialization',
            serializationOf(form.serialization),
            SERIALIZATIONS,
            'What the server was started with (the standalone server defaults to Protobuf)',
          ),
          checkbox('ssl', 'Use HTTPS (when the server or its proxy has TLS)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          renderField({ name: 'username', label: 'Database user', helperText: 'Passed to the database behind the server; empty if it needs none' }),
          renderField({ name: 'password', label: 'Database password', type: 'password' }),
          select('authType', 'HTTP sign-in', authType, AUTH_OPTIONS),
          ...authFields.map(renderField),
          h(
            Mui.Button,
            {
              key: 'list-schemas',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listSchemas,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List schemas',
          ),
          schemaField,
          checkbox('showSystemSchemas', 'Show the system schemas (INFORMATION_SCHEMA and the like)', toggle('showSystemSchemas')),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to the Avatica server over HTTP in JSON or Protobuf, with no driver to install. The SQL Editor runs the SQL of the database behind the server. There is no maintained dbt adapter for Avatica, so the connection has no dbt profile.',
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
            accentColor: '#0F766E',
            Form: AvaticaForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}${conn.basePath ? `/${String(conn.basePath).replace(/^\/+/, '')}` : ''} (${serializationOf(conn.serialization) === 'protobuf' ? 'Protobuf' : 'JSON'})`,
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
      internals: { storeLogin, emptyConnection, normalize, AUTH_OPTIONS, SERIALIZATIONS },
    };
  },
);
